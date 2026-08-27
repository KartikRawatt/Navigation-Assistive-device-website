// ==========================================================================
// NAVIX - High-Precision Multi-Source Geocoding & POI Resolution Engine
// ==========================================================================

class PrecisionGeocoder {
  constructor() {
    this.categoryKeywords = {
      hospital: ['hospital', 'clinic', 'dispensary', 'emergency room', 'medical center'],
      pharmacy: ['pharmacy', 'chemist', 'drugstore', 'medicine shop'],
      metro: ['metro', 'subway', 'train station', 'railway station', 'transit station'],
      bus: ['bus stop', 'bus stand', 'bus station'],
      grocery: ['grocery', 'supermarket', 'convenience store', 'market'],
      bank: ['bank', 'atm'],
      police: ['police', 'police station', 'cop']
    };
  }

  // Clean conversational filler words from voice & text input
  cleanQuery(rawQuery) {
    if (!rawQuery) return "";
    let q = rawQuery.toLowerCase();
    
    const fillers = [
      /^take me to\s+/i,
      /^navigate me to\s+/i,
      /^navigate to\s+/i,
      /^route to\s+/i,
      /^directions to\s+/i,
      /^direction to\s+/i,
      /^way to\s+/i,
      /^show me the way to\s+/i,
      /^show way to\s+/i,
      /^guide me to\s+/i,
      /^how to reach\s+/i,
      /^how to go to\s+/i,
      /^find me\s+/i,
      /^find the nearest\s+/i,
      /^find nearest\s+/i,
      /^nearest\s+/i,
      /^nearby\s+/i,
      /^find\s+/i,
      /^go to\s+/i,
      /^i want to go to\s+/i,
      /^i need to go to\s+/i,
      /^bring me to\s+/i,
      /^lead me to\s+/i,
      /^search for\s+/i,
      /^search\s+/i
    ];

    for (const rx of fillers) {
      q = q.replace(rx, '');
    }

    return q.replace(/[.?!\s]+$/, '').trim();
  }

  // Calculate distance in meters between two lat/lng pairs
  calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3;
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ/2) * Math.sin(Δλ/2);
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
  }

  // Main Precision Geocoding Pipeline
  async searchDestinations(rawQuery, userLat = 28.6139, userLng = 77.2090, limit = 5) {
    const query = this.cleanQuery(rawQuery);
    if (!query || query.length < 2) return [];

    console.log(`[PrecisionGeocoder] Searching for "${query}" near (${userLat}, ${userLng})...`);
    let results = [];

    // 1. Check if Query is a Generic Amenity Category (e.g. "Hospital", "Pharmacy", "Metro")
    const categoryResult = await this._searchNearbyCategory(query, userLat, userLng);
    if (categoryResult && categoryResult.length > 0) {
      results.push(...categoryResult);
    }

    // 2. High-Speed Photon Komoot Search with Proximity Bias
    try {
      const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=${userLat}&lon=${userLng}&limit=${limit * 2}`;
      const res = await fetch(photonUrl);
      const data = await res.json();

      if (data.features && data.features.length > 0) {
        for (const feat of data.features) {
          const lat = feat.geometry.coordinates[1];
          const lng = feat.geometry.coordinates[0];
          const props = feat.properties || {};

          const name = props.name || props.street || props.city || query;
          const addressParts = [props.street, props.district, props.city, props.state, props.country].filter(Boolean);
          const address = addressParts.join(', ') || name;
          const distance = this.calculateDistance(userLat, userLng, lat, lng);

          results.push({
            name: name,
            address: address,
            lat: lat,
            lng: lng,
            distance: distance,
            source: 'photon'
          });
        }
      }
    } catch (err) {
      console.warn("[PrecisionGeocoder] Photon search error:", err);
    }

    // 3. Bounded Nominatim Search (Prioritizes local 25km region)
    if (results.length < limit) {
      try {
        const delta = 0.25; // ~25km bounding box
        const viewbox = `${userLng - delta},${userLat + delta},${userLng + delta},${userLat - delta}`;
        const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&viewbox=${viewbox}&bounded=1&limit=${limit}&addressdetails=1`;
        
        const res = await fetch(nomUrl, { headers: { 'Accept': 'application/json' } });
        const data = await res.json();

        if (data && data.length > 0) {
          for (const item of data) {
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lon);
            const name = item.display_name.split(',')[0];
            const distance = this.calculateDistance(userLat, userLng, lat, lng);

            results.push({
              name: name,
              address: item.display_name,
              lat: lat,
              lng: lng,
              distance: distance,
              source: 'nominatim_bounded'
            });
          }
        }
      } catch (err) {
        console.warn("[PrecisionGeocoder] Bounded Nominatim error:", err);
      }
    }

    // 4. Global Nominatim Fallback
    if (results.length === 0) {
      try {
        const nomGlobalUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=${limit}&addressdetails=1`;
        const res = await fetch(nomGlobalUrl, { headers: { 'Accept': 'application/json' } });
        const data = await res.json();

        if (data && data.length > 0) {
          for (const item of data) {
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lon);
            const name = item.display_name.split(',')[0];
            const distance = this.calculateDistance(userLat, userLng, lat, lng);

            results.push({
              name: name,
              address: item.display_name,
              lat: lat,
              lng: lng,
              distance: distance,
              source: 'nominatim_global'
            });
          }
        }
      } catch (err) {
        console.warn("[PrecisionGeocoder] Global Nominatim error:", err);
      }
    }

    // Deduplicate results by proximity (< 20 meters)
    const unique = [];
    for (const r of results) {
      const isDuplicate = unique.some(u => this.calculateDistance(u.lat, u.lng, r.lat, r.lng) < 25);
      if (!isDuplicate) {
        unique.push(r);
      }
    }

    // Sort by actual physical distance from the user (Closest destination first!)
    unique.sort((a, b) => a.distance - b.distance);

    return unique.slice(0, limit);
  }

  // Search Nearest Real Amenity when a general category is requested
  async _searchNearbyCategory(query, userLat, userLng) {
    let matchedCategory = null;

    for (const [category, keywords] of Object.entries(this.categoryKeywords)) {
      if (keywords.some(k => query.includes(k))) {
        matchedCategory = category;
        break;
      }
    }

    if (!matchedCategory) return [];

    console.log(`[PrecisionGeocoder] Detected category query "${matchedCategory}". Finding nearest real facility...`);
    try {
      const delta = 0.08; // ~8km box
      const viewbox = `${userLng - delta},${userLat + delta},${userLng + delta},${userLat - delta}`;
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&viewbox=${viewbox}&bounded=1&limit=4&addressdetails=1`;
      
      const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
      const data = await res.json();

      if (data && data.length > 0) {
        return data.map(item => {
          const lat = parseFloat(item.lat);
          const lng = parseFloat(item.lon);
          const name = item.display_name.split(',')[0];
          return {
            name: name,
            address: item.display_name,
            lat: lat,
            lng: lng,
            distance: this.calculateDistance(userLat, userLng, lat, lng),
            source: 'category_poi'
          };
        });
      }
    } catch (e) {
      console.warn("[PrecisionGeocoder] Category search fallback:", e);
    }

    return [];
  }
}

window.precisionGeocoder = new PrecisionGeocoder();
