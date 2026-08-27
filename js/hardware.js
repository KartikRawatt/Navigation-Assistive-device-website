// ==========================================================================
// NAVIX Hardware Communication Manager (Web Bluetooth BLE & Web Serial)
// ==========================================================================

const BLE_CONFIG = {
  SERVICE_UUID:        "4fafc201-1fb5-459e-8fcc-c5c9c331914b",
  TELEMETRY_CHAR_UUID: "beb5483e-36e1-4688-b7f5-ea07361b26a8",
  COMMAND_CHAR_UUID:   "825e3612-c287-4340-9a25-c6bf6bb03b9b"
};

class HardwareController {
  constructor() {
    this.connectionType = null; // 'BLE' | 'SERIAL' | null
    this.isConnected = false;
    
    // BLE Handles
    this.bleDevice = null;
    this.bleServer = null;
    this.telemetryChar = null;
    this.commandChar = null;

    // Serial Handles
    this.serialPort = null;
    this.serialReader = null;
    this.serialWriter = null;
    this.keepReadingSerial = false;

    // Callbacks
    this.onTelemetry = null;  // ({ dist, obstacle, sos, bat }) => {}
    this.onStatusChange = null; // (statusText, isConnected, type) => {}
    this.onError = null;
  }

  // ==========================================================================
  // Web Bluetooth (BLE) Manager
  // ==========================================================================
  async connectBLE() {
    if (!navigator.bluetooth) {
      const msg = "Web Bluetooth is not supported in this browser. Please use Chrome or Edge.";
      if (this.onError) this.onError(msg);
      return false;
    }

    try {
      this._updateStatus("Requesting NAVIX Bluetooth Cane...", false, 'BLE');

      this.bleDevice = await navigator.bluetooth.requestDevice({
        filters: [{ name: 'NAVIX-SmartCane' }],
        optionalServices: [BLE_CONFIG.SERVICE_UUID]
      });

      this.bleDevice.addEventListener('gattserverdisconnected', () => {
        this._handleDisconnect("Bluetooth Cane Disconnected");
      });

      this._updateStatus("Connecting to GATT Server...", false, 'BLE');
      this.bleServer = await this.bleDevice.gatt.connect();

      const service = await this.bleServer.getPrimaryService(BLE_CONFIG.SERVICE_UUID);
      this.telemetryChar = await service.getCharacteristic(BLE_CONFIG.TELEMETRY_CHAR_UUID);
      this.commandChar = await service.getCharacteristic(BLE_CONFIG.COMMAND_CHAR_UUID);

      // Start notifications on telemetry characteristic
      await this.telemetryChar.startNotifications();
      this.telemetryChar.addEventListener('characteristicvaluechanged', (event) => {
        const value = new TextDecoder().decode(event.target.value);
        this._parseRawTelemetry(value);
      });

      this.isConnected = true;
      this.connectionType = 'BLE';
      this._updateStatus("Bluetooth Cane Connected", true, 'BLE');
      return true;

    } catch (err) {
      console.error("BLE Connection Error:", err);
      this._handleDisconnect(`BLE Error: ${err.message || err}`);
      return false;
    }
  }

  async disconnectBLE() {
    if (this.bleDevice && this.bleDevice.gatt.connected) {
      await this.bleDevice.gatt.disconnect();
    }
    this._handleDisconnect("Bluetooth Disconnected");
  }

  // ==========================================================================
  // Web Serial API Manager (USB OTG / Cable)
  // ==========================================================================
  async connectSerial() {
    if (!('serial' in navigator)) {
      const msg = "Web Serial API is not supported in this browser. Please use desktop Chrome or Edge.";
      if (this.onError) this.onError(msg);
      return false;
    }

    try {
      this._updateStatus("Select ESP32 USB Serial Port...", false, 'SERIAL');
      this.serialPort = await navigator.serial.requestPort();

      await this.serialPort.open({ baudRate: 115200 });

      this.isConnected = true;
      this.connectionType = 'SERIAL';
      this.keepReadingSerial = true;
      this._updateStatus("USB Serial Cane Connected (115200 baud)", true, 'SERIAL');

      // Start asynchronous line reader
      this._readSerialStream();
      return true;

    } catch (err) {
      console.error("Serial Connection Error:", err);
      this._handleDisconnect(`Serial Error: ${err.message || err}`);
      return false;
    }
  }

  async _readSerialStream() {
    const textDecoder = new TextDecoderStream();
    const readableStreamClosed = this.serialPort.readable.pipeTo(textDecoder.writable);
    const reader = textDecoder.readable.getReader();
    this.serialReader = reader;

    let lineBuffer = "";

    try {
      while (this.keepReadingSerial) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          lineBuffer += value;
          const lines = lineBuffer.split("\n");
          lineBuffer = lines.pop(); // Keep partial line in buffer

          for (const line of lines) {
            const cleanLine = line.trim();
            if (cleanLine.startsWith("{") && cleanLine.endsWith("}")) {
              this._parseRawTelemetry(cleanLine);
            }
          }
        }
      }
    } catch (err) {
      console.warn("Serial stream ended:", err);
    } finally {
      reader.releaseLock();
    }
  }

  async disconnectSerial() {
    this.keepReadingSerial = false;
    if (this.serialReader) {
      try { await this.serialReader.cancel(); } catch (e) {}
    }
    if (this.serialPort) {
      try { await this.serialPort.close(); } catch (e) {}
    }
    this._handleDisconnect("USB Serial Disconnected");
  }

  // ==========================================================================
  // Send Command to ESP32 (Buzzer / Siren / Vibration)
  // ==========================================================================
  async sendCommand(commandStr) {
    if (!this.isConnected) return;

    try {
      if (this.connectionType === 'BLE' && this.commandChar) {
        const encoder = new TextEncoder();
        await this.commandChar.writeValue(encoder.encode(commandStr));
      } else if (this.connectionType === 'SERIAL' && this.serialPort && this.serialPort.writable) {
        const encoder = new TextEncoderStream();
        const writableStreamClosed = encoder.readable.pipeTo(this.serialPort.writable);
        const writer = encoder.writable.getWriter();
        await writer.write(commandStr + "\n");
        writer.releaseLock();
      }
    } catch (err) {
      console.warn("Failed to send command to hardware:", err);
    }
  }

  // ==========================================================================
  // Internal Helpers
  // ==========================================================================
  _parseRawTelemetry(rawStr) {
    try {
      const data = JSON.parse(rawStr);
      if (data && typeof data.dist !== 'undefined') {
        if (this.onTelemetry) {
          this.onTelemetry({
            distance: Number(data.dist),
            obstacle: Boolean(data.obstacle),
            sos: Boolean(data.sos),
            battery: Number(data.bat || 95),
            timestamp: Date.now()
          });
        }
      }
    } catch (e) {
      // Ignored malformed partial frame
    }
  }

  _updateStatus(text, isConnected, type) {
    this.isConnected = isConnected;
    if (this.onStatusChange) {
      this.onStatusChange(text, isConnected, type);
    }
  }

  _handleDisconnect(reason) {
    this.isConnected = false;
    this.connectionType = null;
    this._updateStatus(reason, false, null);
  }
}

// Global Singleton Instance
window.hardwareManager = new HardwareController();
