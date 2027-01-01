import express from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import path from 'path';
import QRCode from 'qrcode';
import slugify from 'slugify';
import mongoose from 'mongoose';
import CommitteeItem from '../models/CommitteeItem.js';
import EventAttendance from '../models/EventAttendance.js';
import User from '../models/User.js';
import { authenticate, requireRoles } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';
import { sendEmail } from '../utils/email.js';
import { BRAND } from '../utils/constants.js';
import { eventAttendanceEmailHtml, committeePostEmailHtml } from '../utils/emailTemplates.js';

const router = express.Router();
const ADMIN_ROLES = ['super_admin', 'content_editor', 'moderator', 'governance_committee'];
const MAX_ATTACHMENTS = 6;
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB each

const ALLOWED_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: MAX_ATTACHMENTS },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext) && !ALLOWED_MIMES.has(file.mimetype)) {
      return cb(new Error('Only PDF, PNG, JPG, or WEBP files are allowed.'));
    }
    cb(null, true);
  }
});

function inferMime(file) {
  if (ALLOWED_MIMES.has(file.mimetype)) return file.mimetype;
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function generateAttendanceCode() {
  return crypto.randomBytes(8).toString('hex');
}

function getClientBaseUrl() {
  return (process.env.CLIENT_URL || 'https://gsha-directory.vercel.app').split(',')[0].trim().replace(/\/+$/, '');
}

// Always points QR code to the built-in attendance check-in page (/committee/attend/:code)
function buildAttendanceUrl(item) {
  if (!item || item.type !== 'event') return '';
  return item.attendanceCode ? `${getClientBaseUrl()}/committee/attend/${item.attendanceCode}` : '';
}

async function broadcastCommitteePost(item) {
  try {
    if (!item || item.status !== 'published') return;
    const users = await User.find({ email: { $exists: true, $ne: '' } }).select('email').lean();
    const emails = Array.from(new Set(users.map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean)));
    if (!emails.length) return;

    const detailUrl = `${getClientBaseUrl()}/announcements/${item.slug || item._id}`;
    const attendanceUrl = item.type === 'event' ? buildAttendanceUrl(item) : '';
    const qrDataUrl = attendanceUrl ? await buildQrDataUrl(attendanceUrl) : '';
    const eventDate = item.eventDate
      ? new Date(item.eventDate).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : '';
    const subject = `${BRAND.shortName} ${item.type === 'event' ? 'Reserve Your Seat' : 'Announcement'}: ${item.title}`;
    const html = committeePostEmailHtml({
      type: item.type,
      title: item.title,
      summary: item.summary,
      body: item.body,
      eventDate,
      eventTime: item.eventTime,
      location: item.location,
      detailUrl,
      attendanceUrl,
      qrDataUrl
    });

    // Send safely in batches so a single bounce never blocks publishing
    const batchSize = 10;
    for (let i = 0; i < emails.length; i += batchSize) {
      const slice = emails.slice(i, i + batchSize);
      await Promise.allSettled(
        slice.map((to) => sendEmail({ to, subject, text: `${item.title}\n\n${item.summary || ''}\n\nView details: ${detailUrl}`, html }))
      );
    }
  } catch (err) {
    console.error('[COMMITTEE] Broadcast email error:', err.message);
  }
}

async function generateUniqueSlug(title, excludeId = null) {
  const base = slugify(String(title || 'update'), { lower: true, strict: true }) || 'update';
  let candidate = base;
  let n = 1;
  while (true) {
    const query = { slug: candidate };
    if (excludeId) query._id = { $ne: excludeId };
    const exists = await CommitteeItem.exists(query);
    if (!exists) return candidate;
    n += 1;
    candidate = `${base}-${n}`;
  }
}

async function ensureEventCode(itemDoc) {
  if (!itemDoc) return itemDoc;
  let dirty = false;
  if (!itemDoc.slug && itemDoc.title) {
    itemDoc.slug = await generateUniqueSlug(itemDoc.title, itemDoc._id);
    dirty = true;
  }
  if (itemDoc.type === 'event' && !itemDoc.attendanceCode) {
    itemDoc.attendanceCode = generateAttendanceCode();
    dirty = true;
  }
  if (dirty) await itemDoc.save();
  return itemDoc;
}

async function buildQrDataUrl(url) {
  if (!url) return '';
  try {
    return await QRCode.toDataURL(url, { width: 320, margin: 2 });
  } catch {
    return '';
  }
}

function stripAttachmentData(item) {
  if (!item) return null;
  const obj = typeof item.toObject === 'function' ? item.toObject() : { ...item };
  if (Array.isArray(obj.attachments)) {
    obj.attachments = obj.attachments.map((a) => ({
      _id: a._id,
      originalName: a.originalName,
      mimeType: a.mimeType,
      size: a.size
    }));
  }
  return obj;
}

async function getOptionalUser(req) {
  try {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (!token) return null;
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'gsha-dev-secret-change-in-production');
    return await User.findById(decoded.id).select('_id name email role companyId').lean();
  } catch {
    return null;
  }
}

function validateItem(body) {
  const type = body.type === 'event' ? 'event' : 'announcement';
  const committee = String(body.committee || 'Website Committee').trim().slice(0, 120) || 'Website Committee';
  const title = String(body.title || '').trim();
  const summary = String(body.summary || '').trim().slice(0, 300);
  const bodyText = String(body.body || '').trim().slice(0, 4000);
  const imageUrl = String(body.imageUrl || '').trim();
  const status = body.status === 'draft' ? 'draft' : 'published';

  if (!title) return { error: 'Title is required.' };
  if (title.length > 160) return { error: 'Title must be 160 characters or fewer.' };
  if (imageUrl && imageUrl.startsWith('data:image/') && imageUrl.length > 450000) {
    return { error: 'Cover image is too large. Please upload a smaller image.' };
  }

  let eventDate = null;
  if (type === 'event' && body.eventDate) {
    const parsed = new Date(body.eventDate);
    if (Number.isNaN(parsed.getTime())) return { error: 'Invalid event date.' };
    eventDate = parsed;
  }

  const eventTime = String(body.eventTime || '').trim().slice(0, 80);
  const location = String(body.location || '').trim().slice(0, 200);
  const maxAttendees = Math.max(0, Math.min(10000, Number(body.maxAttendees) || 0));
  const registrationOpen = body.registrationOpen !== undefined ? Boolean(body.registrationOpen) : true;
  const attendanceLink = String(body.attendanceLink || '').trim().slice(0, 500);

  const rawSpeaker = body.speaker && typeof body.speaker === 'object' ? body.speaker : {};
  const speakerPhoto = String(rawSpeaker.photoUrl || '').trim();
  if (speakerPhoto && speakerPhoto.startsWith('data:image/') && speakerPhoto.length > 250000) {
    return { error: 'Speaker photo is too large. Please upload a smaller image.' };
  }
  const speaker = {
    label: String(rawSpeaker.label || 'Keynote Speaker').trim().slice(0, 60) || 'Keynote Speaker',
    name: String(rawSpeaker.name || '').trim().slice(0, 120),
    title: String(rawSpeaker.title || '').trim().slice(0, 200),
    bio: String(rawSpeaker.bio || '').trim().slice(0, 300),
    photoUrl: speakerPhoto
  };

  return {
    value: {
      type,
      committee,
      title,
      summary,
      body: bodyText,
      imageUrl,
      eventDate,
      eventTime,
      location,
      maxAttendees,
      registrationOpen,
      attendanceLink,
      speaker,
      status
    }
  };
}

// ─── Public / Active User Endpoints ─────────────────────────────────────────

router.get('/', async (req, res) => {
  try {
    const optionalUser = await getOptionalUser(req);
    const filter = { status: 'published' };
    if (req.query.type === 'announcement' || req.query.type === 'event') {
      filter.type = req.query.type;
    }

    const items = await CommitteeItem.find(filter)
      .sort({ type: -1, eventDate: 1, createdAt: -1 })
      .lean();

    const eventIds = items.filter((i) => i.type === 'event').map((i) => i._id);
    const countsMap = new Map();
    const myRegMap = new Map();

    if (eventIds.length > 0) {
      const counts = await EventAttendance.aggregate([
        { $match: { eventId: { $in: eventIds }, status: { $ne: 'cancelled' } } },
        { $group: { _id: '$eventId', count: { $sum: 1 } } }
      ]);
      counts.forEach((c) => countsMap.set(String(c._id), c.count));

      if (optionalUser) {
        const myRegs = await EventAttendance.find({
          eventId: { $in: eventIds },
          userId: optionalUser._id
        }).lean();
        myRegs.forEach((r) => myRegMap.set(String(r.eventId), r));
      }
    }

    res.json({
      items: items.map((item) => ({
        ...stripAttachmentData(item),
        attendeeCount: countsMap.get(String(item._id)) || 0,
        myRegistration: myRegMap.get(String(item._id)) || null
      }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve persistent PDF or image attachment inline
router.get('/:id/attachments/:attachmentId', async (req, res) => {
  try {
    const item = await CommitteeItem.findById(req.params.id).select('+attachments.fileData');
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    if (item.status !== 'published') {
      const optionalUser = await getOptionalUser(req);
      if (!optionalUser || !ADMIN_ROLES.includes(optionalUser.role)) {
        return res.status(404).json({ error: 'Attachment not found.' });
      }
    }

    const att = item.attachments.id(req.params.attachmentId);
    if (!att || !att.fileData) {
      return res.status(404).json({ error: 'Attachment file not found.' });
    }

    const buf = Buffer.isBuffer(att.fileData)
      ? att.fileData
      : Buffer.from(att.fileData.buffer || att.fileData);
    if (!buf.length) {
      return res.status(404).json({ error: 'Attachment file not found.' });
    }

    const safeName = String(att.originalName || 'attachment').replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', att.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.end(buf);
  } catch (err) {
    res.status(404).json({ error: 'Attachment not found.' });
  }
});

// Public event lookup by attendance code (used by check-in page before/after login)
router.get('/attend/:code', async (req, res) => {
  try {
    const code = String(req.params.code || '').trim();
    if (!code) return res.status(404).json({ error: 'Invalid attendance code.' });
    const event = await CommitteeItem.findOne({ attendanceCode: code, type: 'event', status: 'published' }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found or attendance link is invalid.' });
    const optionalUser = await getOptionalUser(req);
    let myRegistration = null;
    if (optionalUser) {
      myRegistration = await EventAttendance.findOne({ eventId: event._id, userId: optionalUser._id }).lean();
    }
    res.json({
      event: {
        _id: event._id,
        title: event.title,
        eventDate: event.eventDate,
        eventTime: event.eventTime,
        location: event.location,
        registrationOpen: event.registrationOpen
      },
      myRegistration
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Mark attendance directly via link click or QR scan (LOGIN REQUIRED)
router.post('/attend/:code', authenticate, async (req, res) => {
  try {
    const code = String(req.params.code || '').trim();
    const event = await CommitteeItem.findOne({ attendanceCode: code, type: 'event', status: 'published' });
    if (!event) return res.status(404).json({ error: 'Event not found or attendance link is invalid.' });
    if (!event.registrationOpen) {
      return res.status(400).json({ error: 'Attendance is currently closed for this event.' });
    }

    const personCount = Math.max(1, Math.min(20, Number(req.body?.personCount) || 1));
    const rawNames = Array.isArray(req.body?.personNames) ? req.body.personNames : [];
    const personNames = rawNames
      .map((n) => String(n || '').trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 20);
    const phone = String(req.body?.phone || '').trim().slice(0, 40);
    const email = String(req.body?.email || req.user.email || '').trim().toLowerCase().slice(0, 160);
    const note = String(req.body?.note || '').trim().slice(0, 500);

    if (personNames.length === 0) {
      return res.status(400).json({ error: 'Please enter the name of at least one person attending.' });
    }
    if (!phone) {
      return res.status(400).json({ error: 'Please enter a contact phone number.' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const existing = await EventAttendance.findOne({ eventId: event._id, userId: req.user._id });
    if (existing && existing.status === 'attended') {
      return res.json({
        alreadyMarked: true,
        message: `Your attendance for "${event.title}" is already marked.`,
        registration: existing
      });
    }

    const primaryName = personNames[0] || req.user.name || req.user.email;
    let registration;
    if (existing) {
      existing.status = 'attended';
      existing.markedAt = new Date();
      existing.attendeeName = primaryName;
      existing.attendeeEmail = email;
      existing.attendeePhone = phone;
      existing.personCount = personCount;
      existing.personNames = personNames;
      existing.note = note;
      existing.companyId = req.user.companyId || existing.companyId || null;
      await existing.save();
      registration = existing;
    } else {
      registration = await EventAttendance.create({
        eventId: event._id,
        userId: req.user._id,
        companyId: req.user.companyId || null,
        attendeeName: primaryName,
        attendeeEmail: email,
        attendeePhone: phone,
        personCount,
        personNames,
        note,
        status: 'attended',
        markedAt: new Date()
      });
    }

    // Send confirmation email to the entered email address
    const eventDateStr = event.eventDate
      ? new Date(event.eventDate).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
      : '';
    try {
      await sendEmail({
        to: email,
        subject: `${BRAND.shortName}: Attendance Confirmed — ${event.title}`,
        text: `Your attendance for "${event.title}" is confirmed.\nPersons: ${personCount}\nNames: ${personNames.join(', ')}\nPhone: ${phone}\nEmail: ${email}`,
        html: eventAttendanceEmailHtml({
          eventTitle: event.title,
          eventDate: eventDateStr,
          eventTime: event.eventTime,
          location: event.location,
          personCount,
          personNames,
          phone,
          email
        })
      });
    } catch (emailErr) {
      console.error('[COMMITTEE] Attendance confirmation email failed:', emailErr.message);
    }

    res.status(201).json({
      alreadyMarked: false,
      message: `Attendance confirmed for "${event.title}"! A confirmation email has been sent to ${email}.`,
      registration
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Public single-item detail endpoint (accepts SEO slug OR MongoDB ObjectId)
router.get('/:id', async (req, res) => {
  try {
    const optionalUser = await getOptionalUser(req);
    const param = String(req.params.id || '').trim();
    const isObjId = mongoose.Types.ObjectId.isValid(param);
    const eventDoc = await CommitteeItem.findOne({
      ...(isObjId ? { $or: [{ slug: param.toLowerCase() }, { _id: param }] } : { slug: param.toLowerCase() }),
      status: 'published'
    });
    if (!eventDoc) return res.status(404).json({ error: 'Announcement or event not found.' });

    let attendeeCount = 0;
    let myRegistration = null;
    let attendanceUrl = '';
    let qrDataUrl = '';

    await ensureEventCode(eventDoc);
    if (eventDoc.type === 'event') {
      attendanceUrl = buildAttendanceUrl(eventDoc);
      qrDataUrl = await buildQrDataUrl(attendanceUrl);
      attendeeCount = await EventAttendance.countDocuments({
        eventId: eventDoc._id,
        status: { $ne: 'cancelled' }
      });
      if (optionalUser) {
        myRegistration = await EventAttendance.findOne({
          eventId: eventDoc._id,
          userId: optionalUser._id
        }).lean();
      }
    }

    res.json({
      item: {
        ...stripAttachmentData(eventDoc),
        attendeeCount,
        myRegistration,
        attendanceUrl,
        qrDataUrl
      }
    });
  } catch {
    res.status(404).json({ error: 'Announcement or event not found.' });
  }
});

router.post('/:id/apply', authenticate, async (req, res) => {
  try {
    const event = await CommitteeItem.findById(req.params.id);
    if (!event || event.status !== 'published') {
      return res.status(404).json({ error: 'Event not found.' });
    }
    if (event.type !== 'event') {
      return res.status(400).json({ error: 'Applications are only open for events.' });
    }
    if (!event.registrationOpen) {
      return res.status(400).json({ error: 'Registration for this event is closed.' });
    }

    const existing = await EventAttendance.findOne({ eventId: event._id, userId: req.user._id });
    if (existing && existing.status !== 'cancelled') {
      return res.status(409).json({ error: 'You have already applied for this event.' });
    }

    if (event.maxAttendees > 0) {
      const currentCount = await EventAttendance.countDocuments({
        eventId: event._id,
        status: { $ne: 'cancelled' }
      });
      if (currentCount >= event.maxAttendees) {
        return res.status(400).json({ error: 'This event has reached full capacity.' });
      }
    }

    const attendeePhone = String(req.body?.phone || '').trim().slice(0, 40);
    const note = String(req.body?.note || '').trim().slice(0, 500);

    let registration;
    if (existing) {
      existing.status = 'applied';
      existing.attendeeName = req.user.name || req.user.email;
      existing.attendeeEmail = req.user.email;
      existing.attendeePhone = attendeePhone;
      existing.note = note;
      existing.companyId = req.user.companyId || null;
      await existing.save();
      registration = existing;
    } else {
      registration = await EventAttendance.create({
        eventId: event._id,
        userId: req.user._id,
        companyId: req.user.companyId || null,
        attendeeName: req.user.name || req.user.email,
        attendeeEmail: req.user.email,
        attendeePhone,
        note,
        status: 'applied'
      });
    }

    res.status(201).json({
      message: `Applied for "${event.title}". See you there!`,
      registration
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id/apply', authenticate, async (req, res) => {
  try {
    const reg = await EventAttendance.findOne({ eventId: req.params.id, userId: req.user._id });
    if (!reg) return res.status(404).json({ error: 'Application not found.' });
    reg.status = 'cancelled';
    await reg.save();
    res.json({ message: 'Your event registration has been cancelled.', registration: reg });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin Endpoints ────────────────────────────────────────────────────────

router.get('/admin/items', authenticate, requireRoles(...ADMIN_ROLES), async (_req, res) => {
  try {
    const items = await CommitteeItem.find({}).sort({ createdAt: -1 }).lean();
    const eventIds = items.filter((i) => i.type === 'event').map((i) => i._id);

    const statsMap = new Map();
    if (eventIds.length > 0) {
      const stats = await EventAttendance.aggregate([
        { $match: { eventId: { $in: eventIds } } },
        {
          $group: {
            _id: '$eventId',
            appliedCount: { $sum: { $cond: [{ $ne: ['$status', 'cancelled'] }, 1, 0] } },
            attendedCount: { $sum: { $cond: [{ $eq: ['$status', 'attended'] }, 1, 0] } },
            absentCount: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } }
          }
        }
      ]);
      stats.forEach((s) => statsMap.set(String(s._id), s));
    }

    res.json({
      items: items.map((item) => {
        const s = statsMap.get(String(item._id)) || { appliedCount: 0, attendedCount: 0, absentCount: 0 };
        return {
          ...stripAttachmentData(item),
          appliedCount: s.appliedCount,
          attendedCount: s.attendedCount,
          absentCount: s.absentCount
        };
      })
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/admin/items', authenticate, requireRoles(...ADMIN_ROLES), async (req, res) => {
  try {
    const { error, value } = validateItem(req.body || {});
    if (error) return res.status(400).json({ error });
    value.slug = await generateUniqueSlug(value.title);
    if (value.type === 'event') {
      value.attendanceCode = generateAttendanceCode();
    }
    const item = await CommitteeItem.create({ ...value, createdBy: req.user._id });
    await recordAudit({
      actor: req.user,
      action: `COMMITTEE_${item.type.toUpperCase()}_CREATED`,
      targetType: 'CommitteeItem',
      targetId: item._id,
      reason: `Created ${item.type}: ${item.title}`
    });
    const attendanceUrl = buildAttendanceUrl(item);
    const qrDataUrl = attendanceUrl ? await buildQrDataUrl(attendanceUrl) : '';

    // Notify all registered users asynchronously when published
    if (item.status === 'published') {
      broadcastCommitteePost(item).catch(() => {});
    }

    res.status(201).json({ item: { ...stripAttachmentData(item), attendanceUrl, qrDataUrl } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/admin/items/:id', authenticate, requireRoles(...ADMIN_ROLES), async (req, res) => {
  try {
    const { error, value } = validateItem(req.body || {});
    if (error) return res.status(400).json({ error });
    value.slug = await generateUniqueSlug(value.title, req.params.id);
    const item = await CommitteeItem.findByIdAndUpdate(req.params.id, value, { new: true });
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    await recordAudit({
      actor: req.user,
      action: `COMMITTEE_${item.type.toUpperCase()}_UPDATED`,
      targetType: 'CommitteeItem',
      targetId: item._id,
      reason: `Updated ${item.type}: ${item.title}`
    });
    res.json({ item: stripAttachmentData(item) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload one or more PDF / image attachments to a committee post (persistent MongoDB storage)
router.post('/admin/items/:id/attachments', authenticate, requireRoles(...ADMIN_ROLES), (req, res) => {
  upload.array('files', MAX_ATTACHMENTS)(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message || 'File upload failed.' });
    }
    try {
      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Please select at least one PDF or image file.' });
      }
      const item = await CommitteeItem.findById(req.params.id);
      if (!item) return res.status(404).json({ error: 'Item not found.' });

      if (item.attachments.length + files.length > MAX_ATTACHMENTS) {
        return res.status(400).json({ error: `Maximum ${MAX_ATTACHMENTS} attachments allowed per post.` });
      }

      for (const f of files) {
        item.attachments.push({
          originalName: f.originalname,
          mimeType: inferMime(f),
          size: f.size || f.buffer.length,
          fileData: f.buffer
        });
      }
      await item.save();

      await recordAudit({
        actor: req.user,
        action: 'COMMITTEE_ATTACHMENT_ADDED',
        targetType: 'CommitteeItem',
        targetId: item._id,
        reason: `Uploaded ${files.length} attachment(s) to ${item.title}`
      });

      res.status(201).json({ item: stripAttachmentData(item), message: `${files.length} file(s) uploaded.` });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
});

// Delete an individual attachment
router.delete('/admin/items/:id/attachments/:attachmentId', authenticate, requireRoles(...ADMIN_ROLES), async (req, res) => {
  try {
    const item = await CommitteeItem.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    const att = item.attachments.id(req.params.attachmentId);
    if (!att) return res.status(404).json({ error: 'Attachment not found.' });
    att.deleteOne();
    await item.save();
    res.json({ item: stripAttachmentData(item), message: 'Attachment removed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/admin/items/:id', authenticate, requireRoles(...ADMIN_ROLES), async (req, res) => {
  try {
    const item = await CommitteeItem.findByIdAndDelete(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    await EventAttendance.deleteMany({ eventId: item._id });
    await recordAudit({
      actor: req.user,
      action: `COMMITTEE_${item.type.toUpperCase()}_DELETED`,
      targetType: 'CommitteeItem',
      targetId: item._id,
      reason: `Deleted ${item.type}: ${item.title}`
    });
    res.json({ message: `${item.title} deleted.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/admin/items/:id/attendance', authenticate, requireRoles(...ADMIN_ROLES), async (req, res) => {
  try {
    const eventDoc = await CommitteeItem.findById(req.params.id);
    if (!eventDoc) return res.status(404).json({ error: 'Event not found.' });
    await ensureEventCode(eventDoc);
    const attendanceUrl = buildAttendanceUrl(eventDoc);
    const qrDataUrl = await buildQrDataUrl(attendanceUrl);
    const records = await EventAttendance.find({ eventId: eventDoc._id })
      .populate('companyId', 'name slug')
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      event: { ...stripAttachmentData(eventDoc), attendanceUrl, qrDataUrl },
      records
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/admin/attendance/:attendanceId', authenticate, requireRoles(...ADMIN_ROLES), async (req, res) => {
  try {
    const allowed = ['applied', 'attended', 'absent', 'cancelled'];
    const status = String(req.body?.status || '').trim();
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid attendance status.' });
    }
    const record = await EventAttendance.findById(req.params.attendanceId);
    if (!record) return res.status(404).json({ error: 'Attendance record not found.' });

    record.status = status;
    record.markedAt = new Date();
    record.markedBy = req.user._id;
    await record.save();

    res.json({ record, message: `Attendance marked as ${status}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
