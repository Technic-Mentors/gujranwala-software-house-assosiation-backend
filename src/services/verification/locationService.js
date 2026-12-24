import axios from 'axios';

const GUJRANWALA_LAT = 32.1617;
const GUJRANWALA_LNG = 74.1883;

// Bounding box covering Gujranwala city & immediate surroundings (Cantt, Rahwali, Satellite Town, DC Road, Model Town, etc.)
function isInsideGujranwalaBounds(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    lat >= 31.85 &&
    lat <= 32.55 &&
    lng >= 73.85 &&
    lng <= 74.55
  );
}

/**
 * Strips common Pakistani building/office prefixes & landmarks so geocoders
 * can match the underlying road, block, or sector when exact unit numbers
 * are not indexed.
 */
function buildLocalQueries(address, city) {
  const queries = [];
  const add = (q) => {
    const clean = String(q || '').replace(/\s+/g, ' ').replace(/^[,\s-]+|[,\s-]+$/g, '').trim();
    if (clean && !queries.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      queries.push(clean);
    }
  };

  if (address) {
    add(`${address}, ${city}, Pakistan`);

    // Remove unit/floor/office noise and landmark clauses ("near ...", "opp ...")
    const cleaned = address
      .replace(/\b(office|suite|flat|room|shop|floor|basement|ground|first|second|third|\d+(st|nd|rd|th))\s*(no\.?|number|#|:)?\s*[\w/-]*/gi, ' ')
      .replace(/\b(near|opp\.?|opposite|behind|beside|adjacent\s+to|next\s+to)\b[^,]*/gi, ' ')
      .replace(/\bplot\s*(no\.?|#)?\s*[\w/-]+/gi, ' ')
      .replace(/,+/g, ',')
      .replace(/\s+/g, ' ')
      .trim();

    if (cleaned) {
      add(`${cleaned}, ${city}, Pakistan`);
    }

    // Try comma-separated segments (often street/area/sector names in PK addresses)
    const parts = cleaned
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length >= 3);

    if (parts.length > 1) {
      add(`${parts.slice(-2).join(', ')}, ${city}, Pakistan`);
      add(`${parts[parts.length - 1]}, ${city}, Pakistan`);
      add(`${parts[0]}, ${city}, Pakistan`);
    }
  }

  return queries;
}

async function queryNominatim(query) {
  const res = await axios.get('https://nominatim.openstreetmap.org/search', {
    timeout: 8000,
    params: {
      q: query,
      format: 'jsonv2',
      limit: 3,
      addressdetails: 1,
      countrycodes: 'pk'
    },
    headers: { 'User-Agent': 'GSHA-Directory-Verification/1.0 (https://gsha.pk)' }
  });
  return Array.isArray(res.data) ? res.data[0] || null : null;
}

async function queryPhoton(query) {
  const res = await axios.get('https://photon.komoot.io/api/', {
    timeout: 8000,
    params: {
      q: query,
      limit: 3,
      lang: 'en',
      lat: GUJRANWALA_LAT,
      lon: GUJRANWALA_LNG
    }
  });
  const features = Array.isArray(res.data?.features) ? res.data.features : [];
  // Prefer a Pakistan result
  const pk = features.find((f) => String(f.properties?.countrycode || '').toUpperCase() === 'PK');
  return pk || features[0] || null;
}

async function queryMapbox(query) {
  if (!process.env.MAPBOX_ACCESS_TOKEN) return null;
  const res = await axios.get('https://api.mapbox.com/search/geocode/v6/forward', {
    timeout: 8000,
    params: {
      q: query,
      country: 'pk',
      limit: 3,
      proximity: `${GUJRANWALA_LNG},${GUJRANWALA_LAT}`,
      access_token: process.env.MAPBOX_ACCESS_TOKEN
    }
  });
  return res.data?.features?.[0] || null;
}

function buildResult({ source, formattedAddress, lat, lng, placeId = '', matchedQuery = '', exactMatch = false, confirmedLocation, checkedAt, maxScore = 25, extraDetails = {} }) {
  const inGujranwala =
    /gujranwala/i.test(formattedAddress || '') ||
    /gujranwala/i.test(extraDetails.cityName || '') ||
    isInsideGujranwalaBounds(lat, lng);

  // Location verification only checks Area + City (not office/building number).
  let score = 12; // area + city matched on map
  if (inGujranwala) score += 9;
  if (confirmedLocation?.confirmedAt) score += 4;

  return {
    status: score >= 21 ? 'pass' : 'partial',
    score: Math.min(maxScore, score),
    maxScore,
    source,
    summary: `Geocoded via ${source.replace(/_/g, ' ')}${inGujranwala ? ' (Gujranwala area confirmed)' : ' (city mismatch)'}.`,
    details: {
      formattedAddress,
      lat,
      lng,
      placeId,
      matchedQuery,
      exactMatch,
      confirmed: Boolean(confirmedLocation?.confirmedAt),
      inGujranwala,
      ...extraDetails
    },
    checkedAt
  };
}

/**
 * Location Verification (25 pts).
 * Provider chain optimized for local Pakistani addresses:
 *  1. Google Maps Geocoding + Places (if GOOGLE_MAPS_API_KEY is set)
 *  2. OpenStreetMap Nominatim (free, rich local streets/areas, multi-query cleanup)
 *  3. Photon / Komoot OSM (free, fuzzy spelling + Gujranwala proximity bias)
 *  4. Mapbox Geocoding v6 (if MAPBOX_ACCESS_TOKEN is set, Gujranwala proximity bias)
 */
export async function verifyLocation(company, confirmedLocation = {}) {
  const checkedAt = new Date();
  const maxScore = 25;

  const primaryLoc = company.locations?.[0] || {};
  // Prefer Area + City only (ignore office/building numbers for geocoding)
  const address = (primaryLoc.area || confirmedLocation.address || primaryLoc.address || '').trim();
  const city = (confirmedLocation.city || primaryLoc.city || 'Gujranwala').trim();
  const queries = buildLocalQueries(address, city);

  if (!address && !confirmedLocation.placeId && (confirmedLocation.lat === null || confirmedLocation.lat === undefined)) {
    return {
      status: 'needs_info',
      score: 0,
      maxScore,
      source: 'none',
      summary: 'No area or city submitted yet.',
      details: { city },
      checkedAt
    };
  }

  // 1. Google Maps (best local street/business coverage when configured)
  if (process.env.GOOGLE_MAPS_API_KEY) {
    for (let i = 0; i < queries.length; i++) {
      const q = queries[i];
      try {
        const geoRes = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
          timeout: 8000,
          params: { address: q, region: 'pk', key: process.env.GOOGLE_MAPS_API_KEY }
        });
        const top = geoRes.data?.results?.[0];
        if (!top) continue;

        const formatted = top.formatted_address || '';
        const gLat = top.geometry?.location?.lat ?? null;
        const gLng = top.geometry?.location?.lng ?? null;
        const inGujranwala = /gujranwala/i.test(formatted) || isInsideGujranwalaBounds(gLat, gLng);
        let placesMatch = false;
        let placeName = '';

        try {
          const placeRes = await axios.get('https://maps.googleapis.com/maps/api/place/findplacefromtext/json', {
            timeout: 8000,
            params: {
              input: `${company.name} ${city}`,
              inputtype: 'textquery',
              fields: 'place_id,name,formatted_address,business_status',
              key: process.env.GOOGLE_MAPS_API_KEY
            }
          });
          const candidate = placeRes.data?.candidates?.[0];
          if (candidate) {
            placesMatch = true;
            placeName = candidate.name || '';
          }
        } catch {
          // supplementary lookup
        }

        let score = 10;
        if (inGujranwala) score += 8;
        if (confirmedLocation.confirmedAt) score += 3;
        if (placesMatch) score += 4;

        return {
          status: score >= 20 ? 'pass' : 'partial',
          score: Math.min(maxScore, score),
          maxScore,
          source: 'google_maps',
          summary: `Geocoded via Google Maps${inGujranwala ? ' (Gujranwala confirmed)' : ' (city mismatch)'}${placesMatch ? ` · Places match: ${placeName}` : ''}.`,
          details: {
            formattedAddress: formatted,
            lat: top.geometry?.location?.lat ?? null,
            lng: top.geometry?.location?.lng ?? null,
            placeId: top.place_id || confirmedLocation.placeId || '',
            matchedQuery: q,
            inGujranwala,
            placesMatch,
            placeName
          },
          checkedAt
        };
      } catch {
        break; // move on to next provider on API error
      }
    }
  }

  // 2. OpenStreetMap Nominatim (free, strong local PK roads/sectors)
  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    try {
      const top = await queryNominatim(q);
      if (top) {
        return buildResult({
          source: 'openstreetmap_nominatim',
          formattedAddress: top.display_name || q,
          lat: Number(top.lat) || null,
          lng: Number(top.lon) || null,
          placeId: String(top.place_id || ''),
          matchedQuery: q,
          exactMatch: i === 0,
          confirmedLocation,
          checkedAt,
          maxScore,
          extraDetails: { cityName: top.address?.city || top.address?.town || top.address?.county || '' }
        });
      }
    } catch {
      break;
    }
  }

  // 3. Photon (Komoot OSM fuzzy geocoder biased to Gujranwala)
  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    try {
      const feature = await queryPhoton(q);
      if (feature) {
        const props = feature.properties || {};
        const coords = feature.geometry?.coordinates || [];
        const formatted = [props.name, props.street, props.district, props.city || props.county, props.state, props.country]
          .filter(Boolean)
          .join(', ');
        return buildResult({
          source: 'photon_osm',
          formattedAddress: formatted || q,
          lat: typeof coords[1] === 'number' ? coords[1] : null,
          lng: typeof coords[0] === 'number' ? coords[0] : null,
          placeId: String(props.osm_id || ''),
          matchedQuery: q,
          exactMatch: i === 0,
          confirmedLocation,
          checkedAt,
          maxScore,
          extraDetails: { cityName: props.city || props.county || '' }
        });
      }
    } catch {
      break;
    }
  }

  // 4. Mapbox fallback (with Gujranwala proximity bias)
  if (process.env.MAPBOX_ACCESS_TOKEN) {
    for (let i = 0; i < queries.length; i++) {
      const q = queries[i];
      try {
        const feature = await queryMapbox(q);
        if (feature) {
          const props = feature.properties || {};
          const coords = feature.geometry?.coordinates || [];
          const formatted = props.full_address || props.name_preferred || props.name || q;
          return buildResult({
            source: 'mapbox',
            formattedAddress: formatted,
            lat: typeof coords[1] === 'number' ? coords[1] : null,
            lng: typeof coords[0] === 'number' ? coords[0] : null,
            placeId: props.mapbox_id || feature.id || '',
            matchedQuery: q,
            exactMatch: i === 0,
            confirmedLocation,
            checkedAt,
            maxScore,
            extraDetails: { cityName: props.context?.place?.name || '' }
          });
        }
      } catch {
        break;
      }
    }
  }

  return {
    status: 'needs_info',
    score: 0,
    maxScore,
    source: 'multi_geocoder',
    summary: 'Address could not be matched. Try including your main road, block, or sector name (e.g., Model Town, Satellite Town, DC Road, GT Road, Gujranwala).',
    details: { queriesTried: queries, city },
    checkedAt
  };
}
