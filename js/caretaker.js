// ==========================================================================
// NAVIX - Caretaker Operations & Footprint Surveillance Engine
// ==========================================================================

let map, marker, polyline;
let footprintMarkers = [];
let showFootprints = true;
let path = [];
let userLat = 28.6139;
let userLng = 77.2090;
let alertCount = 0;
let waypoints = 0;
let lastGeocodedAddressTime = 0;
let lastFootprintCoords = null;

// Toast Utility
function showToast(message, isDanger = false) {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast ${isDanger ? 'toast-danger' : 'toast-success'}`;
  toast.innerHTML = `
    <span class="pulse-dot ${isDanger ? 'pulse-dot-rose' : 'pulse-dot-emerald'}"></span>
    <span>${message}</span>
  `;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4500);
}

// Audio Speech Warning
function speak(text) {
  if ('speechSynthesis' in window) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  }
}

// Initialize Surveillance Map
function initMap() {
  map = L.map('map', {
    zoomControl: false
  }).setView([userLat, userLng], 17);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(map);

  // User Marker
  const userIcon = L.divIcon({
    className: 'custom-user-marker',
    iconSize: [22, 22],
    iconAnchor: [11, 11]
  });

  marker = L.marker([userLat, userLng], { icon: userIcon }).addTo(map);
  marker.bindPopup("<b>User #1 Live Position</b><br>Footprint Tracker Armed").openPopup();
}

window.addEventListener('load', () => {
  initMap();
  setupLiveListeners();
  setupCaretakerAutocomplete();
});

// Recenter Map on User
function recenterCaretakerMap() {
  if (map && marker) {
    map.setView(marker.getLatLng(), 18);
    showToast("Map focused on User #1");
  }
}

// Clear Path & Footprint History
function clearPathHistory() {
  path = [];
  if (polyline) {
    map.removeLayer(polyline);
    polyline = null;
  }

  // Remove footprint markers
  footprintMarkers.forEach(fp => map.removeLayer(fp));
  footprintMarkers = [];

  const historyFeed = document.getElementById("historyFeed");
  if (historyFeed) {
    historyFeed.innerHTML = `<div id="noHistoryMsg" style="text-align: center; color: var(--text-muted); padding: 20px 0; font-size: 0.9rem;">Footprint trail cleared.</div>`;
  }
  waypoints = 0;
  const wpCountEl = document.getElementById("waypointCount");
  if (wpCountEl) wpCountEl.innerText = "0 Steps";
  showToast("Footprint trail cleared");
}

// Toggle Footprints Visibility on Map
function toggleFootprints() {
  showFootprints = !showFootprints;
  footprintMarkers.forEach(fp => {
    if (showFootprints) {
      fp.addTo(map);
    } else {
      map.removeLayer(fp);
    }
  });

  const btn = document.getElementById("footprintToggleBtn");
  if (btn) {
    btn.style.opacity = showFootprints ? "1" : "0.5";
  }
  showToast(showFootprints ? "Footprints visible on map" : "Footprints hidden");
}

// ==========================================================================
// Setup Real-time Telemetry, Footprints & Remote Sync
// ==========================================================================
function setupLiveListeners() {
  if (typeof db === 'undefined' || !db) return;

  // 📍 Live User Telemetry & Footprint Tracking
  db.collection("users").doc("user1").onSnapshot(doc => {
    if (!doc.exists) return;
    const d = doc.data();
    if (!d.lat || !d.lng) return;

    userLat = d.lat;
    userLng = d.lng;
    const pos = [userLat, userLng];

    marker.setLatLng(pos);

    // Track Footprint Step
    handleNewFootprint(userLat, userLng, d);

    // Update Path Polyline
    path.push(pos);
    if (polyline) {
      map.removeLayer(polyline);
    }
    polyline = L.polyline(path, {
      color: '#10b981',
      weight: 4,
      opacity: 0.85,
      lineJoin: 'round'
    }).addTo(map);

    // Update Telemetry Header
    const statusText = document.getElementById("userLiveStatus");
    if (statusText) statusText.innerText = "Live";

    const spdEl = document.getElementById("caretakerSpeed");
    if (spdEl && d.speed !== undefined) spdEl.innerText = `${d.speed} km/h`;

    const batEl = document.getElementById("caretakerBattery");
    if (batEl && d.battery) batEl.innerText = `${d.battery}%`;

    const stepEl = document.getElementById("userStepsCount");
    if (stepEl && d.stepCount !== undefined) stepEl.innerText = `${d.stepCount}`;

    const distEl = document.getElementById("userDistanceWalked");
    if (distEl && d.distanceWalked !== undefined) distEl.innerText = `${d.distanceWalked} m`;

    // Reverse geocode user street address (throttled)
    reverseGeocodeUserAddress(userLat, userLng);
  });

  // 📡 Live ESP32 Hardware Telemetry
  db.collection("device").doc("esp32").onSnapshot(doc => {
    if (!doc.exists) return;
    const d = doc.data();
    if (d.battery) {
      const batEl = document.getElementById("caretakerBattery");
      if (batEl) batEl.innerText = `${d.battery}%`;
    }
    if (d.obstacle && d.distance) {
      showToast(`⚠️ Wearer detected obstacle at ${d.distance}m`, true);
    }
  });

  // 🚨 Emergency SOS Stream (Filter out ghost/fake alerts)
  db.collection("alerts").onSnapshot(snapshot => {
    snapshot.docChanges().forEach(change => {
      if (change.type === "added") {
        const data = change.doc.data();
        // ONLY accept genuine emergency alerts created within the last 2 hours
        if (data && data.isRealEmergency && (Date.now() - (data.time || 0) < 7200000)) {
          addAlertToFeed(data);
        }
      }
    });
  });
}

// Handle Footprint Placement & Step Logging
function handleNewFootprint(lat, lng, telemetry) {
  // Check if position moved by at least 1.2 meters to register a new footstep
  if (lastFootprintCoords) {
    const dist = Math.hypot(lat - lastFootprintCoords.lat, lng - lastFootprintCoords.lng) * 111000;
    if (dist < 1.2) return;
  }
  lastFootprintCoords = { lat, lng };

  waypoints++;
  const wpCountEl = document.getElementById("waypointCount");
  if (wpCountEl) wpCountEl.innerText = `${waypoints} Steps`;

  // Create Footprint Icon on Map
  const fpIcon = L.divIcon({
    className: 'footprint-step-pin',
    html: '👣',
    iconSize: [18, 18],
    iconAnchor: [9, 9]
  });

  const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fpMarker = L.marker([lat, lng], { icon: fpIcon });
  fpMarker.bindTooltip(`<b>Footstep #${waypoints}</b><br>Time: ${timeStr}`);

  if (showFootprints) {
    fpMarker.addTo(map);
  }
  footprintMarkers.push(fpMarker);

  // Keep max 100 footprint pins in memory for performance
  if (footprintMarkers.length > 100) {
    const oldest = footprintMarkers.shift();
    map.removeLayer(oldest);
  }

  // Append to Footprint Trail Log
  const feed = document.getElementById("historyFeed");
  const noMsg = document.getElementById("noHistoryMsg");
  if (noMsg) noMsg.remove();

  const item = document.createElement("div");
  item.className = "feed-item";
  item.innerHTML = `
    <div>
      <span style="font-family: var(--font-mono); font-weight: 700; color: #38bdf8;">👣 Step #${waypoints}</span>
      <div style="font-size: 0.75rem; color: var(--text-muted);">${lat.toFixed(5)}, ${lng.toFixed(5)}</div>
    </div>
    <span class="badge badge-info font-mono" style="font-size: 0.7rem;">${timeStr}</span>
  `;

  feed.insertBefore(item, feed.firstChild);
}

// Real-Time Reverse Geocoding for User Location
async function reverseGeocodeUserAddress(lat, lng) {
  const now = Date.now();
  if (now - lastGeocodedAddressTime < 15000) return; // Once per 15s
  lastGeocodedAddressTime = now;

  try {
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`, {
      headers: { 'Accept': 'application/json' }
    });
    const data = await response.json();
    if (data && data.address) {
      const road = data.address.road || data.address.pedestrian || data.address.neighbourhood || "Street";
      const area = data.address.suburb || data.address.city || "";
      const addrEl = document.getElementById("userAddressText");
      if (addrEl) addrEl.innerText = `📍 Near ${road}, ${area}`;
    }
  } catch (e) {}
}

// ==========================================================================
// 🎯 Caretaker Remote Destination Dispatcher with Autocomplete Suggestions
// ==========================================================================
let caretakerSearchDebounce = null;

function setupCaretakerAutocomplete() {
  const input = document.getElementById("remoteDestinationInput");
  if (!input) return;

  let wrapper = input.parentElement;
  if (!wrapper.classList.contains("search-wrapper-relative")) {
    const parent = wrapper.parentElement;
    const newWrapper = document.createElement("div");
    newWrapper.className = "search-wrapper-relative";
    parent.insertBefore(newWrapper, wrapper);
    newWrapper.appendChild(wrapper);
    wrapper = newWrapper;
  }

  let dropdown = document.getElementById("caretakerSuggestions");
  if (!dropdown) {
    dropdown = document.createElement("div");
    dropdown.id = "caretakerSuggestions";
    dropdown.className = "suggestions-dropdown";
    wrapper.appendChild(dropdown);
  }

  input.addEventListener("input", (e) => {
    const val = e.target.value.trim();
    clearTimeout(caretakerSearchDebounce);
    if (val.length < 2) {
      hideCaretakerSuggestions();
      return;
    }

    caretakerSearchDebounce = setTimeout(async () => {
      if (window.precisionGeocoder) {
        const results = await window.precisionGeocoder.searchDestinations(val, userLat, userLng, 5);
        renderCaretakerSuggestions(results);
      }
    }, 250);
  });

  document.addEventListener("click", (e) => {
    if (!wrapper.contains(e.target)) {
      hideCaretakerSuggestions();
    }
  });
}

function renderCaretakerSuggestions(results) {
  const dropdown = document.getElementById("caretakerSuggestions");
  if (!dropdown) return;

  if (!results || results.length === 0) {
    dropdown.innerHTML = `<div style="padding: 10px; color: var(--text-muted); font-size: 0.85rem; text-align: center;">No matching locations found</div>`;
    dropdown.classList.add("active");
    return;
  }

  dropdown.innerHTML = "";
  results.forEach(res => {
    const item = document.createElement("div");
    item.className = "suggestion-item";

    let distStr = "";
    if (res.distance) {
      distStr = res.distance >= 1000 ? `${(res.distance / 1000).toFixed(1)} km` : `${res.distance} m`;
    }

    item.innerHTML = `
      <div style="min-width: 0; flex-grow: 1;">
        <div class="suggestion-title">${res.name}</div>
        <div class="suggestion-sub">${res.address}</div>
      </div>
      ${distStr ? `<span class="suggestion-distance-tag">${distStr}</span>` : ''}
    `;

    item.onclick = () => {
      document.getElementById("remoteDestinationInput").value = res.name;
      hideCaretakerSuggestions();
      dispatchDestinationToUser(res.name);
    };

    dropdown.appendChild(item);
  });

  dropdown.classList.add("active");
}

function hideCaretakerSuggestions() {
  const dropdown = document.getElementById("caretakerSuggestions");
  if (dropdown) dropdown.classList.remove("active");
}

function dispatchDestinationToUser(customQuery) {
  const input = document.getElementById("remoteDestinationInput");
  const destination = (customQuery || (input ? input.value : "")).trim();
  hideCaretakerSuggestions();

  if (!destination) {
    showToast("Please enter a destination to dispatch", true);
    return;
  }

  if (typeof db !== 'undefined' && db) {
    db.collection("users").doc("user1").set({
      remoteDestination: destination,
      remoteDestinationTime: Date.now()
    });

    showToast(`🎯 Dispatched destination: "${destination}" to User!`);
    speak(`Destination ${destination} dispatched to user.`);
    if (input) input.value = "";
  }
}

function quickDispatch(name) {
  const input = document.getElementById("remoteDestinationInput");
  if (input) input.value = name;
  dispatchDestinationToUser(name);
}

function handleRemoteEnter(e) {
  if (e.key === 'Enter') dispatchDestinationToUser();
}

// ==========================================================================
// Real Emergency Alerts Handler
// ==========================================================================
function addAlertToFeed(data) {
  const feed = document.getElementById("alertsFeed");
  const noMsg = document.getElementById("noAlertsMsg");
  if (noMsg) noMsg.remove();

  alertCount++;
  const countEl = document.getElementById("alertsCount");
  if (countEl) countEl.innerText = `${alertCount} Active`;

  const timeStr = new Date(data.time || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const item = document.createElement("div");
  item.className = "feed-item danger";
  item.innerHTML = `
    <div>
      <div style="font-weight: 700; color: #fb7185; display: flex; align-items: center; gap: 6px;">
        <span class="pulse-dot pulse-dot-rose"></span>
        <span>${data.message || 'GENUINE EMERGENCY SOS'}</span>
      </div>
      <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 2px;">
        Lat: ${(data.lat || userLat).toFixed(4)}, Lng: ${(data.lng || userLng).toFixed(4)}
      </div>
    </div>
    <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
      <span class="badge badge-danger font-mono" style="font-size: 0.7rem;">${timeStr}</span>
      <button class="btn btn-sm btn-ghost" onclick="focusAlertLocation(${data.lat || userLat}, ${data.lng || userLng})" style="padding: 4px 8px; font-size: 0.75rem;">
        Locate
      </button>
    </div>
  `;

  feed.insertBefore(item, feed.firstChild);
  showToast(`🚨 CRITICAL: ${data.message}`, true);
  speak(`Emergency notification. SOS alert received from user device.`);
}

function focusAlertLocation(lat, lng) {
  if (map) {
    map.setView([lat, lng], 19);
    showToast(`Focused on incident coordinates: ${lat.toFixed(4)}, ${lng.toFixed(4)}`);
  }
}

// Remote Safety Tools
function triggerRemoteAlarm() {
  showToast("Triggering Siren on Wearer Device...");
  speak("Remote alarm command transmitted.");
  if (typeof db !== 'undefined' && db) {
    db.collection("device").doc("esp32").set({
      remoteAlarm: true,
      time: Date.now()
    });
  }
}

function callWearer() {
  showToast("Calling wearer phone...");
  setTimeout(() => { window.location.href = "tel:112"; }, 600);
}

function exportRouteLog() {
  const logData = {
    user: "User #1",
    timestamp: new Date().toISOString(),
    totalFootsteps: waypoints,
    coordinates: path
  };

  const blob = new Blob([JSON.stringify(logData, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `navix_footprint_log_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Footprint log exported as JSON");
}