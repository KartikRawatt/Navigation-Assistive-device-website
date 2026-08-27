// ==========================================================================
// NAVIX - High-Precision Google Maps Style Assistive Navigation Engine
// ==========================================================================

let map, userMarker, destMarker, routePolyline;
window.currentLat = 28.6139; // Default coords until GPS resolves
window.currentLng = 77.2090;
window.currentHeading = 0;
window.latestHardwareDistance = 999;
window.latestHardwareBattery = 95;

let isNavigating = false;
let userSpeedValue = 0.0;
let lastSpokenObstacleTime = 0;
let lastObstacleState = false;
let totalDistanceWalkedMeters = 0;
let lastTrackedCoords = null;
let lastRemoteDestinationTimestamp = 0;

window.activeNavigationSteps = [];
window.activeStepIndex = 0;
window.activeDestinationName = "";
let lastStepAnnouncementDist = 99999;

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

// ==========================================================================
// Initialize Google Maps Style High-Precision Map
// ==========================================================================
function initMap() {
  const mapElement = document.getElementById('map');
  if (!mapElement) return;

  map = L.map('map', {
    zoomControl: false,
    maxZoom: 20
  }).setView([window.currentLat, window.currentLng], 17);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(map);

  // Google Maps Blue Location Dot with 45-degree Direction Cone
  const blueDotHtml = `
    <div class="google-blue-dot" id="googleBlueDot">
      <div class="google-heading-cone" id="headingCone"></div>
    </div>
  `;

  const userIcon = L.divIcon({
    className: 'google-blue-dot-container',
    html: blueDotHtml,
    iconSize: [20, 20],
    iconAnchor: [10, 10]
  });

  userMarker = L.marker([window.currentLat, window.currentLng], { icon: userIcon }).addTo(map);
  userMarker.bindPopup("<b>Your Current Position</b><br>High-Precision Pedestrian GPS");

  // Device Compass Heading Tracking (Gyroscope / Orientation)
  if (window.DeviceOrientationEvent) {
    window.addEventListener('deviceorientation', (event) => {
      let heading = event.webkitCompassHeading || (360 - event.alpha);
      if (heading !== undefined && heading !== null) {
        window.currentHeading = Math.round(heading);
        updateHeadingCone(window.currentHeading);
      }
    }, true);
  }

  // Real-Time High-Accuracy Pedestrian GPS Tracking
  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      pos => {
        const newLat = pos.coords.latitude;
        const newLng = pos.coords.longitude;
        const accuracy = pos.coords.accuracy || 5;

        // Calculate step footprint distance
        if (lastTrackedCoords) {
          const stepDist = calculateHaversine(lastTrackedCoords.lat, lastTrackedCoords.lng, newLat, newLng);
          if (stepDist >= 0.5 && stepDist < 100) {
            totalDistanceWalkedMeters += stepDist;
          }
        }
        lastTrackedCoords = { lat: newLat, lng: newLng };

        window.currentLat = newLat;
        window.currentLng = newLng;

        if (pos.coords.speed !== null && pos.coords.speed !== undefined) {
          userSpeedValue = (pos.coords.speed * 3.6).toFixed(1);
          const spdEl = document.getElementById("userSpeed");
          if (spdEl) spdEl.innerHTML = `${userSpeedValue} <span style="font-size:0.8rem; color:var(--text-muted);">km/h</span>`;
        }

        if (pos.coords.heading !== null && pos.coords.heading !== undefined && !isNaN(pos.coords.heading)) {
          window.currentHeading = Math.round(pos.coords.heading);
          updateHeadingCone(window.currentHeading);
        }

        const loc = [window.currentLat, window.currentLng];
        userMarker.setLatLng(loc);

        if (!isNavigating) {
          map.setView(loc, 17);
        }

        const gpsBadge = document.getElementById("gpsBadge");
        if (gpsBadge) {
          gpsBadge.innerText = `GPS: ±${Math.round(accuracy)}m`;
          gpsBadge.className = accuracy <= 15 ? "badge badge-online" : "badge badge-warning";
        }

        checkRouteProgress();
        updateLocation();
      },
      err => {
        console.warn("GPS tracking note:", err.message);
        const gpsBadge = document.getElementById("gpsBadge");
        if (gpsBadge) {
          gpsBadge.innerText = "GPS: Approximate";
          gpsBadge.className = "badge badge-warning";
        }
        updateLocation();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 6000 }
    );
  }

  setupAutocompleteSuggestions();
}

function updateHeadingCone(headingDeg) {
  const cone = document.getElementById("headingCone");
  if (cone) {
    cone.style.transform = `rotate(${headingDeg}deg)`;
  }
  const headingEl = document.getElementById("userHeading");
  if (headingEl) {
    const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const compassDir = directions[Math.round(headingDeg / 45) % 8];
    headingEl.innerText = `${compassDir} ${headingDeg}°`;
  }
}

// ==========================================================================
// Precision Geocoding & High-Precision Routing Engine
// ==========================================================================
async function searchAndRouteDestination(destinationQuery, fromCaretaker = false) {
  const inputEl = document.getElementById("destinationInput");
  const query = (destinationQuery || (inputEl ? inputEl.value : "")).trim();
  hideSuggestions();

  if (!query) {
    showToast("Please specify a destination", true);
    if (window.voiceAssistant) window.voiceAssistant.speak("Please say or enter a destination.");
    return;
  }

  showToast(`🔍 Pinpointing exact location for "${query}"...`);
  if (inputEl) inputEl.value = query;

  try {
    // 1. Resolve Destination via Multi-Source Precision Geocoder
    let candidates = [];
    if (window.precisionGeocoder) {
      candidates = await window.precisionGeocoder.searchDestinations(query, window.currentLat, window.currentLng, 5);
    }

    if (!candidates || candidates.length === 0) {
      showToast(`Could not find "${query}". Try adding a city name or landmark.`, true);
      if (window.voiceAssistant) {
        window.voiceAssistant.speak(`Could not pinpoint ${query}. Please specify a city or nearby street name.`);
      }
      return;
    }

    // Pick top (closest/most relevant) candidate
    const target = candidates[0];
    const targetLat = target.lat;
    const targetLng = target.lng;
    const placeName = target.name;
    const placeAddress = target.address;

    window.activeDestinationName = placeName;
    isNavigating = true;

    // 2. Add Destination Marker on Map
    if (destMarker) map.removeLayer(destMarker);
    if (routePolyline) map.removeLayer(routePolyline);

    const destIcon = L.divIcon({
      className: 'custom-dest-marker',
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });

    destMarker = L.marker([targetLat, targetLng], { icon: destIcon }).addTo(map);
    destMarker.bindPopup(`<b>${placeName}</b><br><span style="font-size:0.8rem; color:#94a3b8;">${placeAddress}</span>`).openPopup();

    // 3. High-Precision Pedestrian Walking Route via OSRM
    let routeCoords = [];
    let totalDistMeters = 0;
    let durationSeconds = 0;
    let stepsList = [];

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/foot/${window.currentLng},${window.currentLat};${targetLng},${targetLat}?overview=full&geometries=geojson&steps=true`;
      const osrmRes = await fetch(osrmUrl);
      const osrmData = await osrmRes.json();

      if (osrmData.routes && osrmData.routes.length > 0) {
        const route = osrmData.routes[0];
        totalDistMeters = Math.round(route.distance);
        durationSeconds = Math.round(route.duration);
        routeCoords = route.geometry.coordinates.map(coord => [coord[1], coord[0]]);

        if (route.legs && route.legs[0] && route.legs[0].steps) {
          stepsList = route.legs[0].steps.map(step => {
            const maneuverType = step.maneuver.type;
            const modifier = step.maneuver.modifier ? step.maneuver.modifier : '';
            const name = step.name || "Street";
            const dist = Math.round(step.distance);

            let arrow = "⬆️";
            let text = `Continue straight on ${name} for ${dist}m.`;

            if (maneuverType === 'turn' || maneuverType === 'end of road') {
              if (modifier.includes('right')) {
                arrow = modifier.includes('slight') ? "↗️" : "➡️";
                text = `Turn right onto ${name} and walk ${dist}m.`;
              } else if (modifier.includes('left')) {
                arrow = modifier.includes('slight') ? "↖️" : "⬅️";
                text = `Turn left onto ${name} and walk ${dist}m.`;
              }
            } else if (maneuverType === 'arrive') {
              arrow = "🏁";
              text = `You have arrived at ${placeName}.`;
            }

            return {
              text: text,
              arrow: arrow,
              road: name,
              location: [step.maneuver.location[1], step.maneuver.location[0]],
              distance: dist
            };
          });
        }
      }
    } catch (osrmErr) {
      console.warn("OSRM routing fallback:", osrmErr);
    }

    // Geodesic fallback if OSRM was offline
    if (routeCoords.length === 0) {
      routeCoords = [
        [window.currentLat, window.currentLng],
        [targetLat, targetLng]
      ];
      totalDistMeters = calculateHaversine(window.currentLat, window.currentLng, targetLat, targetLng);
      durationSeconds = Math.round(totalDistMeters / 1.2);
      stepsList = [{
        text: `Walk directly towards ${placeName} for ${totalDistMeters} meters.`,
        arrow: "⬆️",
        road: placeName,
        location: [targetLat, targetLng],
        distance: totalDistMeters
      }];
    }

    window.activeNavigationSteps = stepsList;
    window.activeStepIndex = 0;
    lastStepAnnouncementDist = 99999;

    // 4. Draw Road-Following Route Line
    routePolyline = L.polyline(routeCoords, {
      color: '#1a73e8',
      weight: 6,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(map);

    map.fitBounds(routePolyline.getBounds(), { padding: [50, 50] });

    // 5. Update Google Maps Style Turn HUD
    const estMinutes = Math.max(1, Math.round(durationSeconds / 60));
    const firstStep = stepsList[0] || { text: `Walk towards ${placeName}.`, arrow: "⬆️", road: placeName, distance: totalDistMeters };

    renderGMapNavHeader(firstStep.arrow, `${firstStep.distance}m`, firstStep.text);

    const distRemEl = document.getElementById("userDistRemaining");
    if (distRemEl) distRemEl.innerText = `${totalDistMeters}m`;

    const statusEl = document.getElementById("status");
    if (statusEl) {
      statusEl.innerHTML = `<span style="color:#1a73e8;">🧭 Navigating to:</span> <b>${placeName}</b> (${totalDistMeters}m • ~${estMinutes} min)`;
    }

    showToast(`🚶 Route: ${placeName} (${totalDistMeters}m)`);

    // 6. Speak out route guidance to visually impaired user
    if (window.voiceAssistant) {
      window.voiceAssistant.playChime('success');
      let speechMsg = "";
      if (fromCaretaker) {
        speechMsg = `Your caretaker has set a destination for you: ${placeName}. Total distance is ${totalDistMeters} meters, about ${estMinutes} minutes walk. Step 1: ${firstStep.text}`;
      } else {
        speechMsg = `Route created to ${placeName}. Total distance is ${totalDistMeters} meters, about ${estMinutes} minutes walk. Step 1: ${firstStep.text}`;
      }
      window.voiceAssistant.speak(speechMsg);
    }

  } catch (err) {
    console.error("Routing error:", err);
    showToast("Error creating route. Please check internet connection.", true);
  }
}

// Google Maps Style Turn Banner Renderer
function renderGMapNavHeader(icon, distStr, textStr) {
  let navHeader = document.getElementById("gmapNavHeader");
  if (!navHeader) {
    const mapWrapper = document.querySelector(".map-card-wrapper");
    if (mapWrapper) {
      navHeader = document.createElement("div");
      navHeader.id = "gmapNavHeader";
      navHeader.className = "gmap-nav-header";
      mapWrapper.appendChild(navHeader);
    }
  }

  if (navHeader) {
    navHeader.style.display = "flex";
    navHeader.innerHTML = `
      <div class="gmap-turn-icon">${icon}</div>
      <div style="flex-grow: 1; min-width: 0;">
        <div class="gmap-turn-dist">${distStr}</div>
        <div class="gmap-turn-text">${textStr}</div>
      </div>
      <button class="btn btn-sm btn-ghost" onclick="cancelCurrentRoute()" style="padding: 6px 12px; font-size: 0.8rem; border-color: rgba(255,255,255,0.2);">
        Exit
      </button>
    `;
  }

  const hudEl = document.getElementById("hudInstruction");
  if (hudEl) hudEl.innerText = textStr;
}

// Check Short-Distance Precision Turn Progress as Blind User Walks
function checkRouteProgress() {
  if (!isNavigating || !window.activeNavigationSteps || window.activeNavigationSteps.length === 0) return;

  const currentStep = window.activeNavigationSteps[window.activeStepIndex];
  if (!currentStep) return;

  const distToStep = calculateHaversine(window.currentLat, window.currentLng, currentStep.location[0], currentStep.location[1]);

  // Update distance countdown on Google Maps HUD
  renderGMapNavHeader(currentStep.arrow, `${distToStep}m`, currentStep.text);

  // Short-distance precision spoken announcements: at 25m, 10m, and arrival
  if (distToStep <= 25 && lastStepAnnouncementDist > 25) {
    lastStepAnnouncementDist = distToStep;
    if (window.voiceAssistant) {
      window.voiceAssistant.speak(`In 25 meters, ${currentStep.text}`);
    }
  } else if (distToStep <= 10 && lastStepAnnouncementDist > 10) {
    lastStepAnnouncementDist = distToStep;
    if (window.voiceAssistant) {
      window.voiceAssistant.speak(`In 10 meters, ${currentStep.text}`);
    }
  }

  // Advance step when reached within 8 meters of checkpoint
  if (distToStep <= 8 && window.activeStepIndex < window.activeNavigationSteps.length - 1) {
    window.activeStepIndex++;
    lastStepAnnouncementDist = 99999;
    const nextStep = window.activeNavigationSteps[window.activeStepIndex];

    renderGMapNavHeader(nextStep.arrow, `${nextStep.distance}m`, nextStep.text);
    if (window.voiceAssistant) {
      window.voiceAssistant.playChime('success');
      window.voiceAssistant.speak(nextStep.text);
    }
  } else if (distToStep <= 6 && window.activeStepIndex === window.activeNavigationSteps.length - 1) {
    // Reached destination!
    isNavigating = false;
    renderGMapNavHeader("🏁", "Arrived", `You have arrived at ${window.activeDestinationName}!`);
    if (window.voiceAssistant) {
      window.voiceAssistant.playChime('success');
      window.voiceAssistant.speak(`Congratulations! You have safely arrived at your destination: ${window.activeDestinationName}.`);
    }
  }
}

// Live Autocomplete Suggestions Handler
let searchDebounceTimer = null;
function setupAutocompleteSuggestions() {
  const input = document.getElementById("destinationInput");
  if (!input) return;

  // Wrap input in search wrapper if not present
  let wrapper = input.parentElement;
  if (!wrapper.classList.contains("search-wrapper-relative")) {
    const parent = wrapper.parentElement;
    const newWrapper = document.createElement("div");
    newWrapper.className = "search-wrapper-relative";
    parent.insertBefore(newWrapper, wrapper);
    newWrapper.appendChild(wrapper);
    wrapper = newWrapper;
  }

  let dropdown = document.getElementById("destinationSuggestions");
  if (!dropdown) {
    dropdown = document.createElement("div");
    dropdown.id = "destinationSuggestions";
    dropdown.className = "suggestions-dropdown";
    wrapper.appendChild(dropdown);
  }

  input.addEventListener("input", (e) => {
    const val = e.target.value.trim();
    clearTimeout(searchDebounceTimer);
    if (val.length < 2) {
      hideSuggestions();
      return;
    }

    searchDebounceTimer = setTimeout(async () => {
      if (window.precisionGeocoder) {
        const results = await window.precisionGeocoder.searchDestinations(val, window.currentLat, window.currentLng, 5);
        renderSuggestions(results);
      }
    }, 250);
  });

  document.addEventListener("click", (e) => {
    if (!wrapper.contains(e.target)) {
      hideSuggestions();
    }
  });
}

function renderSuggestions(results) {
  const dropdown = document.getElementById("destinationSuggestions");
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
      document.getElementById("destinationInput").value = res.name;
      hideSuggestions();
      searchAndRouteDestination(res.name);
    };

    dropdown.appendChild(item);
  });

  dropdown.classList.add("active");
}

function hideSuggestions() {
  const dropdown = document.getElementById("destinationSuggestions");
  if (dropdown) dropdown.classList.remove("active");
}

// Speak current turn instruction again
function repeatCurrentNavigationStep() {
  if (window.activeNavigationSteps && window.activeNavigationSteps.length > 0) {
    const currentStep = window.activeNavigationSteps[window.activeStepIndex];
    if (currentStep && window.voiceAssistant) {
      window.voiceAssistant.speak(`Navigation instruction: ${currentStep.text}`);
    }
  } else {
    if (window.voiceAssistant) {
      window.voiceAssistant.speak("No active route. Say navigate to followed by your destination.");
    }
  }
}

function cancelCurrentRoute() {
  isNavigating = false;
  window.activeNavigationSteps = [];
  window.activeStepIndex = 0;

  if (destMarker) map.removeLayer(destMarker);
  if (routePolyline) map.removeLayer(routePolyline);

  const navHeader = document.getElementById("gmapNavHeader");
  if (navHeader) navHeader.style.display = "none";

  const statusEl = document.getElementById("status");
  if (statusEl) statusEl.innerText = "Navigation ended. Ready for next destination.";

  const hudEl = document.getElementById("hudInstruction");
  if (hudEl) hudEl.innerText = "Ready • Press Space to speak a destination";

  const distRemEl = document.getElementById("userDistRemaining");
  if (distRemEl) distRemEl.innerText = "--";

  showToast("Navigation ended");
}

function recenterMap() {
  if (map && userMarker) {
    map.setView(userMarker.getLatLng(), 18);
    showToast("Centered on your position");
  }
}

// Haversine Distance in Meters
function calculateHaversine(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ/2) * Math.sin(Δλ/2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
}

// ==========================================================================
// Sync Telemetry & Caretaker Remote Destination Listener
// ==========================================================================
function updateLocation() {
  if (typeof db !== 'undefined' && db) {
    const totalSteps = Math.round(totalDistanceWalkedMeters / 0.75);
    db.collection("users").doc("user1").set({
      lat: window.currentLat,
      lng: window.currentLng,
      speed: userSpeedValue,
      heading: window.currentHeading,
      distanceWalked: Math.round(totalDistanceWalkedMeters),
      stepCount: totalSteps,
      battery: window.latestHardwareBattery,
      time: Date.now()
    });
  }
}

function setupCaretakerRemoteListener() {
  if (typeof db === 'undefined' || !db) return;

  // Listen for Caretaker Dispatched Destination in Real Time
  db.collection("users").doc("user1").onSnapshot(doc => {
    if (!doc.exists) return;
    const data = doc.data();

    if (data.remoteDestination && data.remoteDestinationTime) {
      if (data.remoteDestinationTime > lastRemoteDestinationTimestamp) {
        lastRemoteDestinationTimestamp = data.remoteDestinationTime;
        showToast(`🎯 Caretaker set destination: "${data.remoteDestination}"`);
        searchAndRouteDestination(data.remoteDestination, true);
      }
    }
  });
}

// ==========================================================================
// Setup Real Hardware Listeners (BLE & USB Serial)
// ==========================================================================
function setupHardwareIntegration() {
  if (!window.hardwareManager) return;

  window.hardwareManager.onTelemetry = (data) => {
    window.latestHardwareDistance = data.distance;
    window.latestHardwareBattery = data.battery;

    const distEl = document.getElementById("realObstacleDist");
    if (distEl) distEl.innerText = `${data.distance.toFixed(1)} cm`;

    const batEl = document.getElementById("userBattery");
    if (batEl) batEl.innerText = `${data.battery}%`;

    // Real Obstacle Alert
    if (data.obstacle && data.distance <= 75) {
      handleRealObstacleDetected(data.distance);
    } else {
      if (lastObstacleState) dismissObstacleAlert();
    }

    // Physical SOS button pressed on cane
    if (data.sos) {
      sendSOS(true);
    }

    if (typeof db !== 'undefined' && db) {
      db.collection("device").doc("esp32").set({
        obstacle: data.obstacle,
        distance: (data.distance / 100).toFixed(2),
        battery: data.battery,
        time: Date.now()
      });
    }
  };

  window.hardwareManager.onStatusChange = (statusText, isConnected, type) => {
    const btBtn = document.getElementById("btBtn");
    const serialBtn = document.getElementById("serialBtn");
    const statusPill = document.getElementById("deviceStatus");

    if (isConnected) {
      showToast(`🟢 ${statusText}`);
      if (window.voiceAssistant) {
        window.voiceAssistant.speak(`ESP32 Cane connected via ${type}. All sensors active.`);
      }
      if (type === 'BLE' && btBtn) btBtn.classList.add("active");
      if (type === 'SERIAL' && serialBtn) serialBtn.classList.add("active");
      if (statusPill) {
        statusPill.innerText = `🟢 ESP32 Linked (${type})`;
        statusPill.style.color = "#34d399";
      }
    } else {
      showToast(`🔴 ${statusText}`, true);
      if (btBtn) btBtn.classList.remove("active");
      if (serialBtn) serialBtn.classList.remove("active");
      if (statusPill) {
        statusPill.innerText = "🔴 Hardware Disconnected";
        statusPill.style.color = "#f43f5e";
      }
    }
  };
}

// Connect Bluetooth BLE
async function connectBluetooth() {
  if (window.hardwareManager) {
    if (window.hardwareManager.isConnected && window.hardwareManager.connectionType === 'BLE') {
      await window.hardwareManager.disconnectBLE();
    } else {
      await window.hardwareManager.connectBLE();
    }
  }
}

// Connect USB Serial
async function connectUSBSerial() {
  if (window.hardwareManager) {
    if (window.hardwareManager.isConnected && window.hardwareManager.connectionType === 'SERIAL') {
      await window.hardwareManager.disconnectSerial();
    } else {
      await window.hardwareManager.connectSerial();
    }
  }
}

function handleRealObstacleDetected(distanceCm) {
  lastObstacleState = true;
  const banner = document.getElementById("obstacleBanner");
  const distText = document.getElementById("obstacleDistance");

  if (banner) banner.classList.add("active");
  if (distText) distText.innerText = `Obstacle detected at ${distanceCm.toFixed(1)} cm ahead!`;

  if (navigator.vibrate) navigator.vibrate([300, 100, 300]);

  const now = Date.now();
  if (now - lastSpokenObstacleTime > 3500) {
    lastSpokenObstacleTime = now;
    if (window.voiceAssistant) {
      window.voiceAssistant.playChime('alert');
      window.voiceAssistant.speak(`Warning: Obstacle detected ${distanceCm.toFixed(0)} centimeters ahead. Stop.`, true);
    }
  }
}

function dismissObstacleAlert() {
  const banner = document.getElementById("obstacleBanner");
  if (banner) banner.classList.remove("active");
  lastObstacleState = false;
}

// 🚨 Send Genuine Emergency SOS
function sendSOS(fromHardware = false) {
  if (navigator.vibrate) {
    navigator.vibrate([500, 200, 500, 200, 1000]);
  }

  if (window.hardwareManager && window.hardwareManager.isConnected) {
    window.hardwareManager.sendCommand("ALARM");
  }

  if (typeof db !== 'undefined' && db) {
    db.collection("alerts").add({
      lat: window.currentLat,
      lng: window.currentLng,
      message: fromHardware ? "PHYSICAL SOS BUTTON PRESSED ON CANE" : "EMERGENCY SOS TRIGGERED FROM APP",
      severity: "CRITICAL",
      isRealEmergency: true,
      time: Date.now()
    });
  }

  showToast("🚨 EMERGENCY SOS BROADCASTED TO CARETAKERS!", true);
  if (window.voiceAssistant) {
    window.voiceAssistant.playChime('sos');
    window.voiceAssistant.speak("Emergency SOS has been triggered and sent to your caretakers.", true);
  }
}

function callCaretaker() {
  showToast("Calling Primary Caretaker...");
  if (window.voiceAssistant) window.voiceAssistant.speak("Calling primary caretaker dispatch.");
  setTimeout(() => { window.location.href = "tel:112"; }, 800);
}

function handleEnter(e) {
  if (e.key === 'Enter') searchAndRouteDestination();
}

function setPreset(name) {
  document.getElementById("destinationInput").value = name;
  searchAndRouteDestination(name);
}

// On Page Load
window.addEventListener('load', () => {
  initMap();
  setupHardwareIntegration();
  setupCaretakerRemoteListener();

  if (window.voiceAssistant) {
    window.voiceAssistant.speak("NAVIX navigation is active. Tap the screen or press spacebar to speak any destination.");
  }
});