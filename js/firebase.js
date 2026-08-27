// ==========================================================================
// Firebase Configuration & Real-Time Synchronization Engine
// ==========================================================================

const firebaseConfig = {
  apiKey: "YOUR_KEY",
  authDomain: "YOUR_DOMAIN",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

let db = null;
const isPlaceholderConfig = !firebaseConfig.apiKey || firebaseConfig.apiKey === "YOUR_KEY";

// In-memory / Cross-tab Broadcast Fallback for Real-Time Synchronization
class MockFirestore {
  constructor() {
    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('navix_sync_bus') : null;
    this.listeners = new Map();

    if (this.channel) {
      this.channel.onmessage = (event) => {
        const { type, collection, docId, data } = event.data;
        this.notify(collection, docId, data, type);
      };
    }
  }

  collection(collectionName) {
    const self = this;
    return {
      doc(docId) {
        return {
          set(data) {
            const key = `navix_${collectionName}_${docId}`;
            // Merge with existing data if present
            let mergedData = data;
            try {
              const existing = localStorage.getItem(key);
              if (existing) {
                mergedData = { ...JSON.parse(existing), ...data };
              }
            } catch (e) {}

            localStorage.setItem(key, JSON.stringify(mergedData));
            if (self.channel) {
              self.channel.postMessage({ type: 'set', collection: collectionName, docId, data: mergedData });
            }
            self.notify(collectionName, docId, data, 'set');
            return Promise.resolve();
          },
          onSnapshot(callback) {
            const listenerId = `${collectionName}_${docId}_${Math.random()}`;
            const key = `navix_${collectionName}_${docId}`;
            
            const notifyCallback = (data) => {
              callback({
                exists: data !== null && data !== undefined,
                data: () => data || {}
              });
            };

            // Immediate initial emit of existing state
            try {
              const existing = localStorage.getItem(key);
              if (existing) notifyCallback(JSON.parse(existing));
            } catch (e) {}

            self.listeners.set(listenerId, { collection: collectionName, docId, callback: notifyCallback });
            return () => self.listeners.delete(listenerId);
          }
        };
      },
      add(data) {
        const docId = 'alert_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
        const key = `navix_${collectionName}_${docId}`;
        localStorage.setItem(key, JSON.stringify(data));
        
        if (self.channel) {
          self.channel.postMessage({ type: 'added', collection: collectionName, docId, data });
        }
        self.notify(collectionName, null, data, 'added');
        return Promise.resolve({ id: docId });
      },
      onSnapshot(callback) {
        const listenerId = `${collectionName}_all_${Math.random()}`;
        
        const notifyCallback = (data, type) => {
          // Only notify for actual new additions, never fake/empty
          if (data && type === 'added') {
            callback({
              docChanges: () => [
                {
                  type: 'added',
                  doc: { data: () => data }
                }
              ]
            });
          }
        };

        self.listeners.set(listenerId, { collection: collectionName, docId: null, callback: notifyCallback });
        return () => self.listeners.delete(listenerId);
      }
    };
  }

  notify(collection, docId, data, type) {
    this.listeners.forEach((listener) => {
      if (listener.collection === collection) {
        if (listener.docId === null || listener.docId === docId) {
          try {
            listener.callback(data, type);
          } catch (e) {
            console.error('Listener callback error:', e);
          }
        }
      }
    });
  }
}

try {
  if (typeof firebase !== 'undefined' && !isPlaceholderConfig) {
    firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
    console.log("⚡ Connected to Firebase Firestore");
  } else {
    db = new MockFirestore();
    console.log("🚀 Running NAVIX Cross-Tab Real-Time Sync Engine");
  }
} catch (e) {
  console.warn("Falling back to local live broadcast adapter:", e);
  db = new MockFirestore();
}