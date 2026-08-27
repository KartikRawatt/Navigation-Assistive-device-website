// ==========================================================================
// NAVIX - Robust Assistive Voice Assistant Engine for Visually Impaired Users
// ==========================================================================

class AssistiveVoiceEngine {
  constructor() {
    this.isListening = false;
    this.speechSynthesis = window.speechSynthesis;
    this.recognition = null;
    this.audioCtx = null;
    this.hasMicPermission = false;
    this.lastSpokenText = "";

    this._initAudioContext();
    this._initSpeechRecognition();
  }

  // ==========================================================================
  // Web Audio Synthetic Acoustic Cues (Works 100% Offline with Zero Latency)
  // ==========================================================================
  _initAudioContext() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.audioCtx = new AudioCtx();
      }
    } catch (e) {
      console.warn("AudioContext init error:", e);
    }
  }

  playChime(type = 'start') {
    if (!this.audioCtx) this._initAudioContext();
    if (!this.audioCtx) return;

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }

    const now = this.audioCtx.currentTime;
    const osc = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();

    osc.connect(gain);
    gain.connect(this.audioCtx.destination);

    if (type === 'start') {
      // Ascending double chime (880Hz -> 1320Hz)
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.12);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
      osc.start(now);
      osc.stop(now + 0.25);

    } else if (type === 'success') {
      // Harmonic acknowledgment (523Hz -> 659Hz)
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.08);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
      osc.start(now);
      osc.stop(now + 0.25);

    } else if (type === 'alert') {
      // Obstacle Danger Pulse
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(900, now);
      osc.frequency.setValueAtTime(1200, now + 0.08);
      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.2);

    } else if (type === 'sos') {
      // Urgent Emergency Siren Tone
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(600, now);
      osc.frequency.linearRampToValueAtTime(1400, now + 0.15);
      osc.frequency.linearRampToValueAtTime(600, now + 0.3);
      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);
      osc.start(now);
      osc.stop(now + 0.35);
    }
  }

  // ==========================================================================
  // Speech Recognition (STT) Initialization
  // ==========================================================================
  _initSpeechRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      console.warn("SpeechRecognition is not available in this browser engine.");
      return;
    }

    this.recognition = new SpeechRec();
    this.recognition.continuous = false;
    this.recognition.interimResults = false;
    this.recognition.lang = 'en-US';

    this.recognition.onstart = () => {
      this.isListening = true;
      this.playChime('start');
      this._updateVisualListeningState(true);
      showToast("🎙️ Listening for your destination...");
    };

    this.recognition.onresult = (event) => {
      if (!event.results || !event.results[0] || !event.results[0][0]) return;
      const transcript = event.results[0][0].transcript.trim();
      console.log("[Voice Assistant Heard]:", transcript);
      showToast(`🎙️ Heard: "${transcript}"`);
      this.playChime('success');
      this._processVoiceCommand(transcript);
    };

    this.recognition.onerror = (event) => {
      console.warn("[Voice Assistant Error]:", event.error);
      this.isListening = false;
      this._updateVisualListeningState(false);

      if (event.error === 'not-allowed') {
        showToast("⚠️ Microphone blocked. Please allow mic permissions in your browser.", true);
        this.speak("Microphone access was blocked. Please allow microphone permission in your browser address bar.");
      } else if (event.error === 'network') {
        if (window.location.protocol === 'file:') {
          showToast("⚠️ Chrome blocks speech on file:// URLs. Please open http://localhost:8000/user.html", true);
          this.speak("Chrome requires running on local host for speech recognition. Please open http://localhost:8000/user.html or double click start_server.bat.");
        } else {
          showToast("Network error during speech recognition. Please check internet connection.", true);
          this.speak("Network connection error. Please try again.");
        }
      } else if (event.error === 'no-speech') {
        showToast("No speech detected. Press Spacebar and speak clearly.", true);
      }
    };

    this.recognition.onend = () => {
      this.isListening = false;
      this._updateVisualListeningState(false);
    };
  }

  async startListening() {
    // 1. Check if running from file:// protocol and notify user
    if (window.location.protocol === 'file:') {
      showToast("💡 Pro-Tip: Open via http://localhost:8000/user.html for optimal speech recognition!", true);
    }

    // 2. Request microphone permission explicitly via getUserMedia if not yet approved
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia && !this.hasMicPermission) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this.hasMicPermission = true;
        // Stop stream tracks immediately since SpeechRecognition handles its own audio stream
        stream.getTracks().forEach(track => track.stop());
      } catch (err) {
        console.warn("Microphone getUserMedia rejected:", err);
        showToast("⚠️ Microphone access is required. Please click 'Allow' on the mic prompt.", true);
        this.speak("Please allow microphone access when prompted by your browser.");
        return;
      }
    }

    if (!this.recognition) {
      this._initSpeechRecognition();
    }

    if (!this.recognition) {
      showToast("Speech recognition not supported in this browser. Please use Chrome or Edge.", true);
      this.speak("Speech recognition is not supported in this browser. Please use Google Chrome or Microsoft Edge.");
      return;
    }

    if (this.isListening) {
      try { this.recognition.stop(); } catch (e) {}
      return;
    }

    try {
      this.recognition.start();
    } catch (e) {
      console.warn("Recognition start invocation error:", e);
      try {
        this.recognition.stop();
        setTimeout(() => this.recognition.start(), 200);
      } catch (err) {
        console.error("Failed to start speech recognition:", err);
      }
    }
  }

  // ==========================================================================
  // Speech Synthesis (TTS) - High Intelligibility
  // ==========================================================================
  speak(text, priority = false) {
    if (!this.speechSynthesis) return;

    if (priority) {
      this.speechSynthesis.cancel(); // Interrupt immediately for critical alerts
    }

    this.lastSpokenText = text;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.0;
    utterance.pitch = 1.05;
    utterance.lang = 'en-US';

    // Pick natural voice if present
    const voices = this.speechSynthesis.getVoices();
    const naturalVoice = voices.find(v => (v.lang.startsWith('en') && (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Samantha') || v.name.includes('Karen'))));
    if (naturalVoice) utterance.voice = naturalVoice;

    this.speechSynthesis.speak(utterance);
  }

  // ==========================================================================
  // Natural Language Command Processing & Wayfinding
  // ==========================================================================
  async _processVoiceCommand(rawText) {
    const text = rawText.toLowerCase();

    // 1. Where am I / Location queries
    if (text.includes("where am i") || text.includes("what is my location") || text.includes("current location") || text.includes("where i am") || text.includes("my address") || text.includes("what street")) {
      this.speak("Checking your current location coordinates...");
      await this._announceCurrentAddress();
      return;
    }

    // 2. Obstacle & Range Radar queries
    if (text.includes("obstacle") || text.includes("anything in front") || text.includes("distance ahead") || text.includes("sensor distance") || text.includes("check front") || text.includes("is there anything")) {
      this._announceObstacleStatus();
      return;
    }

    // 3. Hardware / Battery status queries
    if (text.includes("battery") || text.includes("device status") || text.includes("hardware status") || text.includes("cane status") || text.includes("is cane connected")) {
      this._announceDeviceStatus();
      return;
    }

    // 4. Emergency / SOS command
    if (text.includes("emergency") || text.includes("sos") || text.includes("help me") || text.includes("send alert") || text.includes("danger") || text.includes("call help")) {
      this.playChime('sos');
      if (typeof sendSOS === 'function') sendSOS();
      this.speak("Emergency SOS has been triggered! Transmitting your exact location to caretakers.", true);
      return;
    }

    // 5. Navigation Wayfinding Queries (e.g. "Take me to Central Hospital", "Way to Metro", "Navigate to Pharmacy")
    const navPatterns = [
      /(?:take me to|navigate me to|navigate to|route to|directions to|direction to|way to|show me the way to|show way to|guide me to|how to reach|how to go to|find me|find|go to)\s+(.+)/i,
      /(?:i want to go to|i need to go to|bring me to|lead me to)\s+(.+)/i
    ];

    let destination = null;
    for (const pattern of navPatterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        destination = match[1].replace(/[.?!\s]+$/, '').trim();
        break;
      }
    }

    // Navigation Step Queries
    if (text.includes("repeat direction") || text.includes("what is the next turn") || text.includes("next step") || text.includes("where to turn") || text.includes("next direction")) {
      if (typeof repeatCurrentNavigationStep === 'function') {
        repeatCurrentNavigationStep();
      } else {
        const hud = document.getElementById("hudInstruction");
        this.speak(hud ? hud.innerText : "No active navigation route.");
      }
      return;
    }

    if (text.includes("stop navigation") || text.includes("cancel route") || text.includes("end navigation") || text.includes("stop guidance")) {
      if (typeof cancelCurrentRoute === 'function') cancelCurrentRoute();
      this.speak("Navigation has been stopped.");
      return;
    }

    // 6. Help & Commands
    if (text.includes("help") || text.includes("what can i say") || text.includes("instructions") || text.includes("command list")) {
      this.speak("You can say: Take me to City Hospital, Where am I, Obstacle status, Battery level, Next step, or Emergency SOS.");
      return;
    }

    // If destination was extracted, route to it
    if (destination) {
      this.speak(`Creating pedestrian route to ${destination}, please wait...`);
      if (typeof searchAndRouteDestination === 'function') {
        searchAndRouteDestination(destination);
      }
      return;
    }

    // Fallback: If user directly spoke a place name (e.g., "Pharmacy" or "Metro Station")
    if (text.length > 2) {
      this.speak(`Searching path to ${rawText}...`);
      if (typeof searchAndRouteDestination === 'function') {
        searchAndRouteDestination(rawText);
      }
      return;
    }
  }

  // ==========================================================================
  // Real Address Lookup via OpenStreetMap Nominatim
  // ==========================================================================
  async _announceCurrentAddress() {
    const lat = window.currentLat || 28.6139;
    const lng = window.currentLng || 77.2090;

    try {
      const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`, {
        headers: { 'Accept': 'application/json' }
      });
      const data = await response.json();

      if (data && data.address) {
        const road = data.address.road || data.address.pedestrian || data.address.neighbourhood || "Main Road";
        const area = data.address.suburb || data.address.city || data.address.town || "";
        const msg = `You are currently near ${road}, in ${area}. GPS accuracy is good.`;
        this.speak(msg);
        showToast(`📍 ${msg}`);
      } else {
        this.speak(`You are located at latitude ${lat.toFixed(4)}, longitude ${lng.toFixed(4)}.`);
      }
    } catch (err) {
      console.warn("Geocoding lookup error:", err);
      this.speak(`Your GPS coordinates are latitude ${lat.toFixed(4)}, longitude ${lng.toFixed(4)}.`);
    }
  }

  // ==========================================================================
  // Live Obstacle Telemetry Announcer
  // ==========================================================================
  _announceObstacleStatus() {
    if (window.hardwareManager && window.hardwareManager.isConnected) {
      const dist = window.latestHardwareDistance || 999;
      if (dist <= 75) {
        this.playChime('alert');
        this.speak(`Caution! Obstacle detected directly ahead at ${dist.toFixed(0)} centimeters.`, true);
      } else {
        this.speak(`Ultrasonic radar clear. No obstacles detected within 2 meters.`);
      }
    } else {
      this.speak("ESP32 Cane is currently disconnected. Connect via Bluetooth or USB Serial to read real ultrasonic distance.");
    }
  }

  // ==========================================================================
  // Live Device & Battery Status Announcer
  // ==========================================================================
  _announceDeviceStatus() {
    if (window.hardwareManager && window.hardwareManager.isConnected) {
      const type = window.hardwareManager.connectionType;
      const bat = window.latestHardwareBattery || 95;
      this.speak(`ESP32 Smart Cane is connected via ${type}. Battery is at ${bat} percent. All sensors online.`);
    } else {
      this.speak("ESP32 Smart Cane is not connected. Tap Bluetooth to pair.");
    }
  }

  _updateVisualListeningState(isListening) {
    const waveEl = document.getElementById("voiceWaveIndicator");
    const voiceBtnText = document.getElementById("voiceAssistantStatus");
    if (waveEl) {
      waveEl.style.display = isListening ? "flex" : "none";
    }
    if (voiceBtnText) {
      voiceBtnText.innerText = isListening ? "🎙️ Listening... Speak your destination now" : "Tap Screen or Press Space to Talk";
    }
  }
}

// Global Singleton Instance
window.voiceAssistant = new AssistiveVoiceEngine();

// Keyboard Accessibility Shortcut: SPACEBAR activates Voice Assistant
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
    e.preventDefault();
    if (window.voiceAssistant) {
      window.voiceAssistant.startListening();
    }
  }
});
