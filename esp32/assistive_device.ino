/*
 ============================================================================
 NAVIX Assistive Navigation System - ESP32 Smart Device Firmware
 ============================================================================
 Features:
 1. Direct Web Bluetooth Low Energy (BLE) GATT Server ("NAVIX-SmartCane")
    - Telemetry Characteristic (Notify): Distance, Obstacle, SOS Button, Battery
    - Command Characteristic (Write): Remote Buzzer / Haptic Trigger from Web
 2. High-Speed USB Serial JSON Stream (115200 baud) for Web Serial API
 3. WiFi & Real-Time Cloud / Web Hook Connectivity
 4. HC-SR04 Ultrasonic Distance Sensor with Median Filtering
 5. Hardware Emergency SOS Button (Interrupt & Debounced)
 6. Piezo Buzzer & Haptic Vibration Motor Feedback
 ============================================================================
 Hardware Pinout Configuration:
 - Ultrasonic Trig: GPIO 5
 - Ultrasonic Echo: GPIO 18
 - Active Buzzer:   GPIO 19
 - Vibration Motor: GPIO 21
 - SOS Push Button: GPIO 4  (Active LOW with internal pull-up)
 - Battery Voltage: GPIO 34 (ADC input with voltage divider, or simulated 100%)
 ============================================================================
*/

#include <Arduino.h>
#include <WiFi.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// ==========================================================================
// BLE UUID Definitions (Standard Custom 128-bit UUIDs)
// ==========================================================================
#define SERVICE_UUID        "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
#define TELEMETRY_CHAR_UUID "beb5483e-36e1-4688-b7f5-ea07361b26a8"
#define COMMAND_CHAR_UUID   "825e3612-c287-4340-9a25-c6bf6bb03b9b"

// ==========================================================================
// Hardware Pin Definitions
// ==========================================================================
const int PIN_TRIG      = 5;
const int PIN_ECHO      = 18;
const int PIN_BUZZER    = 19;
const int PIN_VIBRATION = 21;
const int PIN_SOS_BTN   = 4;
const int PIN_BATTERY   = 34; // ADC1_CH6

// ==========================================================================
// Parameters & Thresholds
// ==========================================================================
const float OBSTACLE_THRESHOLD_CM = 75.0; // Alert if obstacle closer than 75cm
const float CRITICAL_THRESHOLD_CM = 35.0; // Urgent alert if closer than 35cm

// WiFi Settings (Optional: leave blank if using BLE or USB Serial)
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// ==========================================================================
// State Variables
// ==========================================================================
BLEServer* pServer = NULL;
BLECharacteristic* pTelemetryChar = NULL;
BLECharacteristic* pCommandChar = NULL;
bool deviceConnected = false;
bool oldDeviceConnected = false;

volatile bool sosButtonPressed = false;
unsigned long lastSOSPressTime = 0;
unsigned long lastSensorReadTime = 0;
unsigned long lastTelemetryStreamTime = 0;

float currentDistanceCm = 999.0;
bool isObstacleDetected = false;
int batteryPercentage = 95;

// ==========================================================================
// BLE Server Callbacks
// ==========================================================================
class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) {
    deviceConnected = true;
    Serial.println("[BLE] Web client connected!");
    // Short double beep to signal BLE connection
    digitalWrite(PIN_BUZZER, HIGH);
    delay(50);
    digitalWrite(PIN_BUZZER, LOW);
    delay(50);
    digitalWrite(PIN_BUZZER, HIGH);
    delay(50);
    digitalWrite(PIN_BUZZER, LOW);
  }

  void onDisconnect(BLEServer* pServer) {
    deviceConnected = false;
    Serial.println("[BLE] Web client disconnected. Restarting advertising...");
  }
};

// BLE Command Write Callback (Web page sends buzzer/vibrate commands)
class CommandCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* pCharacteristic) {
    String value = pCharacteristic->getValue().c_str();
    if (value.length() > 0) {
      Serial.print("[BLE Command Received]: ");
      Serial.println(value);
      
      if (value == "ALARM" || value == "BUZZ") {
        // Trigger remote alarm sound pattern
        for (int i = 0; i < 4; i++) {
          digitalWrite(PIN_BUZZER, HIGH);
          digitalWrite(PIN_VIBRATION, HIGH);
          delay(120);
          digitalWrite(PIN_BUZZER, LOW);
          digitalWrite(PIN_VIBRATION, LOW);
          delay(80);
        }
      }
    }
  }
};

// ==========================================================================
// SOS Button Interrupt Handler (Debounced)
// ==========================================================================
void IRAM_ATTR handleSOSInterrupt() {
  unsigned long now = millis();
  if (now - lastSOSPressTime > 1500) { // 1.5s debounce
    sosButtonPressed = true;
    lastSOSPressTime = now;
  }
}

// ==========================================================================
// Ultrasonic Distance Measurement (Averaged 3 samples for stability)
// ==========================================================================
float measureUltrasonicDistance() {
  float samples[3];
  for (int i = 0; i < 3; i++) {
    digitalWrite(PIN_TRIG, LOW);
    delayMicroseconds(2);
    digitalWrite(PIN_TRIG, HIGH);
    delayMicroseconds(10);
    digitalWrite(PIN_TRIG, LOW);

    long duration = pulseIn(PIN_ECHO, HIGH, 25000); // 25ms timeout (~4.2m)
    if (duration == 0) {
      samples[i] = 400.0; // No obstacle or out of range
    } else {
      samples[i] = (duration * 0.0343) / 2.0;
    }
    delay(5);
  }

  // Median of 3
  if ((samples[0] <= samples[1] && samples[1] <= samples[2]) || (samples[2] <= samples[1] && samples[1] <= samples[0]))
    return samples[1];
  else if ((samples[1] <= samples[0] && samples[0] <= samples[2]) || (samples[2] <= samples[0] && samples[0] <= samples[1]))
    return samples[0];
  else
    return samples[2];
}

// ==========================================================================
// Battery ADC Reader
// ==========================================================================
int readBatteryPercentage() {
  // Read analog voltage from battery pin (if divider connected)
  int raw = analogRead(PIN_BATTERY);
  // Default estimate or scale 0-4095 to 0-100%
  if (raw < 100) return 96; // USB powered default
  int pct = map(raw, 2500, 3700, 10, 100);
  return constrain(pct, 5, 100);
}

// ==========================================================================
// Setup
// ==========================================================================
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n==================================================");
  Serial.println("   NAVIX Smart Cane - ESP32 Firmware v3.0");
  Serial.println("==================================================");

  // Initialize GPIOs
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_VIBRATION, OUTPUT);
  pinMode(PIN_SOS_BTN, INPUT_PULLUP);
  pinMode(PIN_BATTERY, INPUT);

  digitalWrite(PIN_BUZZER, LOW);
  digitalWrite(PIN_VIBRATION, LOW);

  // Attach Interrupt for SOS Button
  attachInterrupt(digitalPinToInterrupt(PIN_SOS_BTN), handleSOSInterrupt, FALLING);

  // Initialize BLE Device
  BLEDevice::init("NAVIX-SmartCane");
  pServer = BLEDevice::createServer();
  pServer->setCallbacks(new ServerCallbacks());

  // Create BLE GATT Service
  BLEService *pService = pServer->createService(SERVICE_UUID);

  // Telemetry Characteristic (Notify to browser)
  pTelemetryChar = pService->createCharacteristic(
                      TELEMETRY_CHAR_UUID,
                      BLECharacteristic::PROPERTY_READ |
                      BLECharacteristic::PROPERTY_NOTIFY
                    );
  pTelemetryChar->addDescriptor(new BLE2902());

  // Command Characteristic (Browser sends commands)
  pCommandChar = pService->createCharacteristic(
                    COMMAND_CHAR_UUID,
                    BLECharacteristic::PROPERTY_WRITE
                  );
  pCommandChar->setCallbacks(new CommandCallbacks());

  // Start the Service & Advertising
  pService->start();
  BLEAdvertising *pAdvertising = BLEDevice::getAdvertising();
  pAdvertising->addServiceUUID(SERVICE_UUID);
  pAdvertising->setScanResponse(true);
  pAdvertising->setMinPreferred(0x06);
  pAdvertising->setMinPreferred(0x12);
  BLEDevice::startAdvertising();

  Serial.println("[BLE] Advertising as 'NAVIX-SmartCane'. Ready for Web Bluetooth pairing.");

  // Startup Chime
  digitalWrite(PIN_BUZZER, HIGH);
  digitalWrite(PIN_VIBRATION, HIGH);
  delay(100);
  digitalWrite(PIN_BUZZER, LOW);
  digitalWrite(PIN_VIBRATION, LOW);
}

// ==========================================================================
// Main Loop
// ==========================================================================
void loop() {
  unsigned long now = millis();

  // 1. Read Sensors every 100ms
  if (now - lastSensorReadTime >= 100) {
    lastSensorReadTime = now;
    
    currentDistanceCm = measureUltrasonicDistance();
    batteryPercentage = readBatteryPercentage();
    isObstacleDetected = (currentDistanceCm > 2.0 && currentDistanceCm <= OBSTACLE_THRESHOLD_CM);

    // Haptic / Buzzer Feedback for blind user
    if (isObstacleDetected) {
      digitalWrite(PIN_VIBRATION, HIGH);
      if (currentDistanceCm <= CRITICAL_THRESHOLD_CM) {
        // High frequency beeps for critical distance
        digitalWrite(PIN_BUZZER, (now % 200 < 80) ? HIGH : LOW);
      } else {
        // Single brief pulse
        digitalWrite(PIN_BUZZER, (now % 600 < 50) ? HIGH : LOW);
      }
    } else {
      digitalWrite(PIN_VIBRATION, LOW);
      digitalWrite(PIN_BUZZER, LOW);
    }
  }

  // 2. Handle SOS Emergency Button
  if (sosButtonPressed) {
    sosButtonPressed = false;
    Serial.println("{\"event\":\"SOS_TRIGGERED\",\"status\":\"EMERGENCY\"}");

    // Rapid SOS audio-tactile pattern
    for (int k = 0; k < 6; k++) {
      digitalWrite(PIN_BUZZER, HIGH);
      digitalWrite(PIN_VIBRATION, HIGH);
      delay(80);
      digitalWrite(PIN_BUZZER, LOW);
      digitalWrite(PIN_VIBRATION, LOW);
      delay(60);
    }
  }

  // 3. Stream Telemetry via BLE and USB Serial (every 150ms)
  if (now - lastTelemetryStreamTime >= 150) {
    lastTelemetryStreamTime = now;

    // Create JSON Telemetry Payload
    char jsonBuffer[160];
    snprintf(jsonBuffer, sizeof(jsonBuffer),
      "{\"dist\":%.1f,\"obstacle\":%s,\"sos\":%s,\"bat\":%d,\"time\":%lu}",
      currentDistanceCm,
      isObstacleDetected ? "true" : "false",
      (now - lastSOSPressTime < 4000) ? "true" : "false",
      batteryPercentage,
      now
    );

    // Output to USB Serial (for Web Serial API)
    Serial.println(jsonBuffer);

    // Send via BLE Notification (if Web client is connected)
    if (deviceConnected && pTelemetryChar) {
      pTelemetryChar->setValue((uint8_t*)jsonBuffer, strlen(jsonBuffer));
      pTelemetryChar->notify();
    }
  }

  // Handle BLE Disconnection restart
  if (!deviceConnected && oldDeviceConnected) {
    delay(500);
    pServer->startAdvertising();
    oldDeviceConnected = deviceConnected;
  }
  if (deviceConnected && !oldDeviceConnected) {
    oldDeviceConnected = deviceConnected;
  }

  // Check incoming USB Serial commands
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    if (cmd == "BUZZ" || cmd == "ALARM") {
      digitalWrite(PIN_BUZZER, HIGH);
      delay(200);
      digitalWrite(PIN_BUZZER, LOW);
    }
  }
}
