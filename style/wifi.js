/**
 * WriteEasy — WiFi (WebSocket) Module (Final Optimized)
 * ================================================
 * Handles WebSocket connection to the ESP32 smart sensor.
 */

const WIFI_CONFIG = {
    PORT: 80,
    MAX_BUFFER: 5000,
    CONNECT_TIMEOUT: 5000 // 5 seconds to attempt connection
};

const wifiState = {
    socket: null,
    connected: false,
    sensorBuffer: [],
    isRecording: false,
    strokeId: 0,
    lastTimestamp: 0,
    penDown: false
};

async function connectToSensor(ip) {
    // FIX 1: Explicitly trim the IP to remove hidden spaces from input fields
    const cleanIP = ip.trim();

    // Close any dead or existing sockets before trying a new one
    if (wifiState.socket) {
        console.log("🔄 Cleaning up old connection attempt...");
        wifiState.socket.onclose = null; // Prevent recursion
        wifiState.socket.onerror = null;
        wifiState.socket.close();
    }

    return new Promise((resolve) => {
        try {
            // FIX 2: Construct URL and log it to confirm no typos
            const wsUrl = `ws://${cleanIP}:${WIFI_CONFIG.PORT}`;
            console.log(`📡 Opening WebSocket at: ${wsUrl}`);

            const ws = new WebSocket(wsUrl);

            const timeout = setTimeout(() => {
                if (ws.readyState !== WebSocket.OPEN) {
                    console.error("⏱️ Connection Timed Out. Verify ESP32 IP on Hotspot.");
                    ws.close();
                    resolve(false);
                }
            }, WIFI_CONFIG.CONNECT_TIMEOUT);

            ws.onopen = () => {
                clearTimeout(timeout);
                wifiState.socket = ws;
                wifiState.connected = true;

                console.log("✅ SUCCESS: Connected to ESP32 Pen!");
                updateWiFiUI(true);
                if (typeof showToast === "function") showToast("📡 Sensor connected!");
                resolve(true);
            };

            ws.onmessage = onSensorData;

            ws.onclose = (event) => {
                clearTimeout(timeout);
                console.log(`🔌 Connection closed (Code: ${event.code})`);
                if (wifiState.connected) {
                    onDisconnected();
                }
                resolve(false);
            };

            // FIX 3: Robust Error Handling for "Address Unreachable"
            ws.onerror = (err) => {
                clearTimeout(timeout);
                console.error("❌ Network Error: Connection refused or unreachable.");
                // This usually triggers if the Hotspot is isolating devices
                wifiState.connected = false;
                updateWiFiUI(false);
                resolve(false);
            };

        } catch (error) {
            console.error("🚨 Critical Error during WebSocket init:", error);
            resolve(false);
        }
    });
}

function disconnectSensor() {
    if (wifiState.socket) {
        wifiState.socket.close();
    }
    onDisconnected();
}

function onDisconnected() {
    console.log("🔌 Sensor disconnected");
    wifiState.connected = false;
    wifiState.socket = null;
    updateWiFiUI(false);
    if (typeof showToast === "function") showToast("🔌 Sensor disconnected");
}

function onSensorData(event) {
    let parsed;
    try {
        parsed = JSON.parse(event.data);
    } catch (e) {
        // Log non-JSON messages (helpful for debugging "Hello" strings from ESP32)
        console.log("📝 Received text:", event.data);
        return;
    }

    // Extraction with fallbacks
    const ax = parsed.ax ?? 0;
    const ay = parsed.ay ?? 0;
    const az = parsed.az ?? 0;
    const gx = parsed.gx ?? 0;
    const gy = parsed.gy ?? 0;
    const gz = parsed.gz ?? 0;
    const pressure = parsed.pressure ?? 0;

    const timestamp = Date.now();

    // Logic for stroke detection
    const isPenDown = pressure > 0.1;

    if (isPenDown && !wifiState.penDown) {
        wifiState.strokeId++;
        wifiState.penDown = true;
    } else if (!isPenDown && wifiState.penDown) {
        wifiState.penDown = false;
    }

    const reading = {
        timestamp,
        ax, ay, az,
        gx, gy, gz,
        pressure,
        stroke_id: wifiState.strokeId
    };

    if (wifiState.isRecording) {
        wifiState.sensorBuffer.push(reading);

        if (wifiState.sensorBuffer.length > WIFI_CONFIG.MAX_BUFFER) {
            wifiState.sensorBuffer.shift();
        }

        if (typeof updateMotionDot === "function") {
            updateMotionDot(gx, gy);
        }

        const status = document.getElementById("writing-status");
        if (status) {
            status.textContent = isPenDown
                ? `✏️ Writing... (${wifiState.sensorBuffer.length} readings)`
                : `⏸️ Pen lifted (${wifiState.sensorBuffer.length} readings)`;
        }
    }
}

function startRecording() {
    wifiState.sensorBuffer = [];
    wifiState.strokeId = 0;
    wifiState.penDown = false;
    wifiState.isRecording = true;
    wifiState.lastTimestamp = Date.now();
    console.log("🔴 Recording started");
}

function stopRecording() {
    wifiState.isRecording = false;
    const data = [...wifiState.sensorBuffer];
    console.log(`⏹️ Recording stopped. Captured ${data.length} points.`);
    return data;
}

function getRecordedFeatures() {
    return wifiState.sensorBuffer.map(r => [
        r.ax, r.ay, r.az,
        r.gx, r.gy, r.gz,
        r.pressure
    ]);
}

function updateWiFiUI(connected) {
    const wifiStatusEl = document.getElementById("wifi-status");
    const wifiText = document.getElementById("wifi-text");
    const writingArea = document.getElementById("writing-area");
    const settingsWiFi = document.getElementById("settings-wifi-status");

    if (wifiStatusEl) wifiStatusEl.classList.toggle("connected", connected);

    if (wifiText) {
        wifiText.textContent = connected ? "ESP32 connected ✅" : "Tap to connect sensor";
    }

    if (writingArea) writingArea.classList.toggle("pen-connected", connected);

    if (settingsWiFi) {
        settingsWiFi.textContent = connected ? "Connected ✅" : "Not connected";
    }

    if (typeof APP_STATE !== "undefined") {
        APP_STATE.wifiConnected = connected;
    }
}

console.log("📡 WiFi module ready for M4 connection.");