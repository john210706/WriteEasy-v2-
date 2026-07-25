#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <MadgwickAHRS.h>
#include <WiFi.h>
#include <WebSocketsServer.h>

// -------- HARDWARE PINS --------
#define FSR_PIN 34
#define FLEX1_PIN 32
#define FLEX2_PIN 35

Adafruit_MPU6050 mpu;
Madgwick filter;

// -------- WIFI CONFIGURATION --------
const char* ssid = "Harini";
const char* password = "cassano565";

// -------- WEBSOCKET CONFIGURATION --------
// Port 80 is more likely to bypass hotspot firewalls than 81
WebSocketsServer webSocket = WebSocketsServer(80); 

// -------- SENSOR VARIABLES --------
float offsetX, offsetY, offsetZ;
float sampleFreq = 100.0;
float ewmaFlex1 = 0;
float ewmaFlex2 = 0;
bool firstFlexRead = true;
const float flexAlpha = 0.15f;
const float VOLTAGE_THRESHOLD = 0.1; // server.py start threshold

// -------- WEBSOCKET EVENT HANDLER --------
void webSocketEvent(uint8_t num, WStype_t type, uint8_t * payload, size_t length) {
    switch(type) {
        case WStype_DISCONNECTED:
            Serial.printf("[%u] Disconnected from MacBook\n", num);
            break;
        case WStype_CONNECTED: {
            IPAddress ip = webSocket.remoteIP(num);
            Serial.printf("[%u] Connected from Laptop IP: %d.%d.%d.%d\n", num, ip[0], ip[1], ip[2], ip[3]);
            // FIX: Instant JSON response to prevent browser timeout
            webSocket.sendTXT(num, "{\"status\":\"connected\",\"msg\":\"WriteEasy Pen Ready\"}"); 
        }
            break;
        case WStype_TEXT:
            // Handle incoming data if necessary
            break;
    }
}

void setup() {
    Serial.begin(115200);

    pinMode(FSR_PIN, INPUT);
    pinMode(FLEX1_PIN, INPUT);
    pinMode(FLEX2_PIN, INPUT);

    // 1. WiFi Connection
    Serial.println("Connecting to WiFi...");
    WiFi.begin(ssid, password);

    while (WiFi.status() != WL_CONNECTED) {
        delay(500);
        Serial.print(".");
    }

    Serial.println("\n✅ WiFi Connected");
    Serial.print("📍 ESP32 IP: ");
    Serial.println(WiFi.localIP());

    // 2. Start WebSocket Server
    webSocket.begin();
    webSocket.onEvent(webSocketEvent);

    // 3. Initialize I2C and MPU6050
    Wire.begin(21, 22); // SDA=21, SCL=22
    Wire.setClock(400000);
    
    if (!mpu.begin(0x68)) {
        Serial.println("❌ MPU6050 not found! Check wiring. Continuing anyway...");
        // REMOVED THE INFINITE LOOP HERE so that the WebSocket server can still boot up!
    }

    filter.begin(sampleFreq);
    mpu.setAccelerometerRange(MPU6050_RANGE_2_G);
    mpu.setGyroRange(MPU6050_RANGE_250_DEG);
    mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);

    // 4. Calibration
    Serial.println("⚖️ Calibrating... Keep pen steady.");
    float sx=0, sy=0, sz=0;
    for(int i=0; i<500; i++){
        sensors_event_t a, g, temp;
        mpu.getEvent(&a, &g, &temp);
        sx += a.acceleration.x;
        sy += a.acceleration.y;
        sz += a.acceleration.z;
        delay(2);
    }
    offsetX = sx/500;
    offsetY = sy/500;
    offsetZ = sz/500;
    Serial.println("✅ Calibration Complete");
}

void loop() {
    // webSocket.loop() must run constantly to maintain communication
    webSocket.loop();

    sensors_event_t a, g, temp;
    mpu.getEvent(&a, &g, &temp);

    // Filter Gravity
    a.acceleration.x -= offsetX;
    a.acceleration.y -= offsetY;
    a.acceleration.z -= (offsetZ - 9.81);

    // Madgwick Filter Update
    filter.updateIMU(
        g.gyro.x * 57.2958f,
        g.gyro.y * 57.2958f,
        g.gyro.z * 57.2958f,
        a.acceleration.x,
        a.acceleration.y,
        a.acceleration.z
    );

    float fsrVoltage = (analogRead(FSR_PIN)/4095.0) * 3.3;
    float rawFlex1 = (analogRead(FLEX1_PIN)/4095.0) * 3.3;
    float rawFlex2 = (analogRead(FLEX2_PIN)/4095.0) * 3.3;

    // EWMA Flex Smoothing
    if(firstFlexRead){
        ewmaFlex1 = rawFlex1;
        ewmaFlex2 = rawFlex2;
        firstFlexRead = false;
    } else {
        ewmaFlex1 = flexAlpha * rawFlex1 + (1 - flexAlpha) * ewmaFlex1;
        ewmaFlex2 = flexAlpha * rawFlex2 + (1 - flexAlpha) * ewmaFlex2;
    }

    static unsigned long lastSend = 0;

    if(webSocket.connectedClients() > 0) {
        // Only stream data when the pen is pressed (FSR > 0.1V)
        if(fsrVoltage > VOLTAGE_THRESHOLD) {
            if(millis() - lastSend > 15) { // ~66Hz
                String json = "{";
                json += "\"ax\":" + String(a.acceleration.x, 4) + ",";
                json += "\"ay\":" + String(a.acceleration.y, 4) + ",";
                json += "\"az\":" + String(a.acceleration.z, 4) + ",";
                json += "\"gx\":" + String(g.gyro.x * 57.2958f, 4) + ",";
                json += "\"gy\":" + String(g.gyro.y * 57.2958f, 4) + ",";
                json += "\"gz\":" + String(g.gyro.z * 57.2958f, 4) + ",";
                json += "\"pressure\":" + String(fsrVoltage, 4); // Matches server.py key
                json += "}";
                
                webSocket.broadcastTXT(json);
                lastSend = millis();
            }
        }
    }
}