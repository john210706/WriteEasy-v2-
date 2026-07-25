/**
 * WriteEasy — BLE (Bluetooth Low Energy) Module
 * ================================================
 * Handles real Bluetooth connection to the ESP32 smart pen
 * using the Web Bluetooth API.
 *
 * HOW IT WORKS:
 *   1. User clicks "Scan for Pen"
 *   2. Browser shows a Bluetooth device picker
 *   3. User selects the ESP32 pen
 *   4. App connects and subscribes to sensor data
 *   5. ESP32 streams: ax, ay, az, gx, gy, gz, pressure
 *   6. This module buffers the data and triggers callbacks
 *
 * WHAT YOUR HARDWARE TEAM NEEDS TO TELL YOU:
 *   - The SERVICE_UUID their ESP32 firmware uses
 *   - The CHARACTERISTIC_UUID for the sensor data stream
 *   - The byte format (how they pack the 7 float values)
 *
 * Update the UUIDs below once your hardware team provides them.
 */

// ============================================================
// CONFIGURATION — Update these with your ESP32's actual UUIDs
// ============================================================

// ⚠️ REPLACE THESE with the real UUIDs from your ESP32 firmware
const BLE_CONFIG = {
    // The BLE service UUID advertised by your ESP32
    SERVICE_UUID: '4fafc201-1fb5-459e-8fcc-c5c9c331914b',

    // The BLE characteristic UUID that streams sensor data
    CHARACTERISTIC_UUID: 'beb5483e-36e1-4688-b7f5-ea07361b26a8',

    // Name prefix of your ESP32 device (helps filter during scan)
    DEVICE_NAME_PREFIX: 'WriteEasy',

    // How sensor data is packed in each BLE notification (28 bytes = 7 floats × 4 bytes)
    // Format: [ax(4), ay(4), az(4), gx(4), gy(4), gz(4), pressure(4)] — little-endian floats
    BYTES_PER_READING: 28,
};


// ============================================================
// BLE CONNECTION STATE
// ============================================================
const bleState = {
    device: null,
    server: null,
    service: null,
    characteristic: null,
    connected: false,
    sensorBuffer: [],      // Buffered sensor readings for current letter
    isRecording: false,     // True when actively recording a letter
    strokeId: 0,
    lastTimestamp: 0,
    penDown: false,
};


// ============================================================
// CONNECT TO PEN
// ============================================================

/**
 * Scan for and connect to the WriteEasy pen via Web Bluetooth.
 * This opens the browser's Bluetooth device picker.
 *
 * @returns {Promise<boolean>} true if connected successfully
 */
async function connectToPen() {
    // Check if Web Bluetooth is supported
    if (!navigator.bluetooth) {
        showToast('⚠️ Bluetooth not supported in this browser. Use Chrome on Android or desktop.');
        console.error('Web Bluetooth API not available');
        return false;
    }

    try {
        console.log('🔍 Scanning for WriteEasy pen...');

        // Request the device — browser shows a picker dialog
        bleState.device = await navigator.bluetooth.requestDevice({
            // Option A: Filter by name prefix
            filters: [
                { namePrefix: BLE_CONFIG.DEVICE_NAME_PREFIX },
            ],
            optionalServices: [BLE_CONFIG.SERVICE_UUID],

            // Option B: If name filtering doesn't work, uncomment this instead:
            // acceptAllDevices: true,
            // optionalServices: [BLE_CONFIG.SERVICE_UUID],
        });

        console.log(`📱 Found device: ${bleState.device.name}`);

        // Listen for disconnection
        bleState.device.addEventListener('gattserverdisconnected', onDisconnected);

        // Connect to GATT server
        console.log('🔗 Connecting to GATT server...');
        bleState.server = await bleState.device.gatt.connect();

        // Get the sensor data service
        console.log('📡 Getting sensor service...');
        bleState.service = await bleState.server.getPrimaryService(BLE_CONFIG.SERVICE_UUID);

        // Get the sensor data characteristic
        console.log('📊 Getting sensor characteristic...');
        bleState.characteristic = await bleState.service.getCharacteristic(
            BLE_CONFIG.CHARACTERISTIC_UUID
        );

        // Subscribe to notifications (ESP32 pushes data continuously)
        await bleState.characteristic.startNotifications();
        bleState.characteristic.addEventListener(
            'characteristicvaluechanged',
            onSensorData
        );

        bleState.connected = true;
        console.log('✅ Connected to WriteEasy pen!');

        // Update app UI
        updateBLEUI(true);
        showToast('🖊️ Smart Pen connected!');
        speak('Smart pen connected! Ready to write!');

        return true;

    } catch (error) {
        console.error('BLE connection error:', error);

        if (error.name === 'NotFoundError') {
            showToast('No pen found. Make sure it\'s turned on!');
        } else if (error.name === 'SecurityError') {
            showToast('⚠️ Bluetooth permission denied.');
        } else {
            showToast('Connection failed. Try again!');
        }

        return false;
    }
}


/**
 * Disconnect from the pen.
 */
async function disconnectPen() {
    if (bleState.device && bleState.device.gatt.connected) {
        bleState.device.gatt.disconnect();
    }
    onDisconnected();
}


/**
 * Called when the pen disconnects (intentionally or due to range/battery).
 */
function onDisconnected() {
    console.log('🔌 Pen disconnected');
    bleState.connected = false;
    bleState.device = null;
    bleState.server = null;
    bleState.service = null;
    bleState.characteristic = null;

    updateBLEUI(false);
    showToast('🔌 Pen disconnected');
}


// ============================================================
// SENSOR DATA HANDLING
// ============================================================

/**
 * Called every time the ESP32 sends a sensor reading via BLE notification.
 * Parses the raw bytes into sensor values and buffers them.
 *
 * Expected byte format (28 bytes, little-endian floats):
 *   Bytes 0-3:   ax  (accelerometer X)
 *   Bytes 4-7:   ay  (accelerometer Y)
 *   Bytes 8-11:  az  (accelerometer Z)
 *   Bytes 12-15: gx  (gyroscope X)
 *   Bytes 16-19: gy  (gyroscope Y)
 *   Bytes 20-23: gz  (gyroscope Z)
 *   Bytes 24-27: pressure (FSR value)
 */
function onSensorData(event) {
    const dataView = event.target.value; // DataView object

    if (dataView.byteLength < BLE_CONFIG.BYTES_PER_READING) {
        console.warn('Incomplete sensor packet:', dataView.byteLength, 'bytes');
        return;
    }

    // Parse the 7 float values (little-endian)
    const ax = dataView.getFloat32(0, true);
    const ay = dataView.getFloat32(4, true);
    const az = dataView.getFloat32(8, true);
    const gx = dataView.getFloat32(12, true);
    const gy = dataView.getFloat32(16, true);
    const gz = dataView.getFloat32(20, true);
    const pressure = dataView.getFloat32(24, true);

    const timestamp = Date.now();

    // Detect pen-down / pen-up transitions for stroke segmentation
    const isPenDown = pressure > 0.1;
    if (isPenDown && !bleState.penDown) {
        // Pen just touched paper — new stroke
        bleState.strokeId++;
        bleState.penDown = true;
    } else if (!isPenDown && bleState.penDown) {
        // Pen just lifted
        bleState.penDown = false;
    }

    // Create reading object
    const reading = {
        timestamp,
        ax, ay, az,
        gx, gy, gz,
        pressure,
        stroke_id: bleState.strokeId,
    };

    // Buffer the reading if we're recording
    if (bleState.isRecording) {
        bleState.sensorBuffer.push(reading);

        // Update motion dot with live gyroscope data
        if (typeof updateMotionDot === 'function') {
            updateMotionDot(gx, gy);
        }

        // Update the writing status indicator
        const status = document.getElementById('writing-status');
        if (status) {
            status.textContent = isPenDown
                ? `✏️ Writing... (${bleState.sensorBuffer.length} readings)`
                : `⏸️ Pen lifted (${bleState.sensorBuffer.length} readings)`;
        }
    }
}


// ============================================================
// RECORDING CONTROLS
// ============================================================

/**
 * Start recording sensor data for a new letter attempt.
 */
function startRecording() {
    bleState.sensorBuffer = [];
    bleState.strokeId = 0;
    bleState.penDown = false;
    bleState.isRecording = true;
    bleState.lastTimestamp = Date.now();
    console.log('🔴 Recording started');
}

/**
 * Stop recording and return the captured sensor data.
 * @returns {Array} Array of sensor readings
 */
function stopRecording() {
    bleState.isRecording = false;
    const data = [...bleState.sensorBuffer];
    console.log(`⏹️ Recording stopped. ${data.length} readings captured.`);
    return data;
}

/**
 * Get the recorded sensor data as a format ready for the ML model.
 * Returns the 7 feature values as a 2D array: [[ax,ay,az,gx,gy,gz,pressure], ...]
 *
 * @returns {number[][]} 2D array of sensor readings
 */
function getRecordedFeatures() {
    return bleState.sensorBuffer.map(r => [
        r.ax, r.ay, r.az,
        r.gx, r.gy, r.gz,
        r.pressure,
    ]);
}


// ============================================================
// UI UPDATES
// ============================================================

/**
 * Update all BLE-related UI elements.
 */
function updateBLEUI(connected) {
    // BLE status bar on home screen
    const bleStatusEl = document.getElementById('ble-status');
    const bleText = document.getElementById('ble-text');
    if (bleStatusEl) {
        bleStatusEl.classList.toggle('connected', connected);
    }
    if (bleText) {
        bleText.textContent = connected
            ? `${bleState.device?.name || 'Pen'} connected`
            : 'Tap to connect pen';
    }

    // Writing area border
    const writingArea = document.getElementById('writing-area');
    if (writingArea) {
        writingArea.classList.toggle('pen-connected', connected);
    }

    // Settings screen
    const settingsBle = document.getElementById('settings-ble-status');
    if (settingsBle) {
        settingsBle.textContent = connected ? 'Connected ✅' : 'Not connected';
    }

    // Update the app state
    if (typeof APP_STATE !== 'undefined') {
        APP_STATE.bleConnected = connected;
    }
}


// ============================================================
// EXPORT for use in app.js
// ============================================================
// These functions are available globally for app.js to call:
//   connectToPen()      — Scan and connect
//   disconnectPen()     — Disconnect
//   startRecording()    — Begin capturing sensor data
//   stopRecording()     — Stop and return data
//   getRecordedFeatures() — Get data as 2D array for ML model

console.log('📡 BLE module loaded. Call connectToPen() to start.');
