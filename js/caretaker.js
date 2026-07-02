let map, marker, path = [];
let polyline;

function initMap() {
  map = L.map('map').setView([0, 0], 15);
  
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(map);

  marker = L.marker([0, 0]).addTo(map);
}

window.onload = initMap;

// 📍 Live tracking
db.collection("users").doc("user1").onSnapshot(doc => {
  if (!doc.exists) return;
  
  let d = doc.data();
  let pos = [d.lat, d.lng];

  marker.setLatLng(pos);
  map.setView(pos, 15);

  path.push(pos);

  if (polyline) {
    map.removeLayer(polyline);
  }
  
  polyline = L.polyline(path, { color: 'blue' }).addTo(map);

  document.getElementById("history").innerHTML += 
    `<p>${d.lat.toFixed(4)}, ${d.lng.toFixed(4)}</p>`;
});

// 🚨 Alerts
db.collection("alerts").onSnapshot(snapshot => {
  snapshot.docChanges().forEach(change => {
    if (change.type === "added") {
      document.getElementById("alerts").innerHTML += 
        `<p style="color:#f00;">🚨 SOS ALERT!</p>`;
    }
  });
});