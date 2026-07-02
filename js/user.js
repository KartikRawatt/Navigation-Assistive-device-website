let map, marker;
let currentLat, currentLng;

function initMap() {
  // Initialize map centered on a default location
  map = L.map('map').setView([0, 0], 15);
  
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(map);

  marker = L.marker([0, 0]).addTo(map);

  // Watch position and update map
  navigator.geolocation.watchPosition(pos => {
    currentLat = pos.coords.latitude;
    currentLng = pos.coords.longitude;

    let loc = [currentLat, currentLng];
    marker.setLatLng(loc);
    map.setView(loc, 15);

    updateLocation();
  });
}

window.onload = initMap;

// 📶 WiFi
let wifiConnected = false;
function connectWiFi() {
  wifiConnected = !wifiConnected;
  let wifiBtn = document.getElementById("wifiBtn");
  let status = document.getElementById("deviceStatus");
  
  if (wifiConnected) {
    wifiBtn.classList.add("connected");
    status.innerText = "🟢 WiFi Connected";
    document.getElementById("status").innerText = "📶 WiFi Connected";
  } else {
    wifiBtn.classList.remove("connected");
    status.innerText = "🔴 WiFi Disconnected";
    document.getElementById("status").innerText = "Ready";
  }
}

// 🔵 Bluetooth
let bluetoothConnected = false;
function connectBluetooth() {
  bluetoothConnected = !bluetoothConnected;
  let btBtn = document.getElementById("btBtn");
  let status = document.getElementById("deviceStatus");
  
  if (bluetoothConnected) {
    btBtn.classList.add("connected");
    status.innerText = "🟢 Bluetooth Connected";
    document.getElementById("status").innerText = "🔵 Bluetooth Connected";
  } else {
    btBtn.classList.remove("connected");
    status.innerText = "🔴 Bluetooth Disconnected";
    document.getElementById("status").innerText = "Ready";
  }
}

// 🧭 Navigation
function startNavigation() {
  let dest = document.getElementById("destination").value;
  document.getElementById("status").innerText = "🧭 Navigating to: " + dest;
  // Note: Full routing requires additional API. For now, show destination
  alert("Navigation to " + dest + " started!");
}

// 📍 Send location
function updateLocation() {
  db.collection("users").doc("user1").set({
    lat: currentLat,
    lng: currentLng,
    time: Date.now()
  });
}

// 🚨 SOS
function sendSOS() {
  db.collection("alerts").add({
    lat: currentLat,
    lng: currentLng,
    message: "SOS",
    time: Date.now()
  });
}

// ⚠️ Obstacle
db.collection("device").doc("esp32").onSnapshot(doc => {
  if (!doc.exists) return;

  if (doc.data().obstacle) {
    document.getElementById("status").innerText = "⚠️ OBSTACLE AHEAD";
    navigator.vibrate([500,200,500]);
  }
});