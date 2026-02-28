/**
 * ESP32 Firmware — DHT22 humidity + capacitive moisture sensor
 *
 * Libraries (install via Arduino Library Manager or platformio.ini):
 *   - PubSubClient
 *   - ArduinoJson
 *   - DHT sensor library (Adafruit)
 *
 * Wiring:
 *   - DHT22 data pin → GPIO 4
 *   - Capacitive moisture sensor analog out → GPIO 34 (ADC1)
 *
 * After CDK deploy, retrieve credentials:
 *   aws secretsmanager get-secret-value \
 *     --secret-id iot/esp32-01/cert \
 *     --query SecretString --output text | jq .
 * Then paste AWS_CERT_CA, AWS_CERT_CRT, AWS_CERT_PRIVATE below.
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <DHT.h>

// --- Config (replace with your values after cdk deploy) ---
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASS     = "YOUR_WIFI_PASSWORD";
const char* AWS_ENDPOINT  = "YOUR_IOT_ENDPOINT.iot.us-east-1.amazonaws.com";
const char* THING_NAME    = "esp32-01";

// Paste from: aws secretsmanager get-secret-value --secret-id iot/esp32-01/cert
// Also download: curl -o AmazonRootCA1.pem https://www.amazontrust.com/repository/AmazonRootCA1.pem
const char* AWS_CERT_CA   = R"EOF(-----BEGIN CERTIFICATE-----
REPLACE_WITH_AmazonRootCA1.pem_CONTENTS
-----END CERTIFICATE-----)EOF";

const char* AWS_CERT_CRT  = R"EOF(-----BEGIN CERTIFICATE-----
REPLACE_WITH_certificatePem_FROM_SECRET
-----END CERTIFICATE-----)EOF";

const char* AWS_CERT_PRIVATE = R"EOF(-----BEGIN RSA PRIVATE KEY-----
REPLACE_WITH_privateKey_FROM_SECRET
-----END RSA PRIVATE KEY-----)EOF";

// Topics
#define SHADOW_UPDATE_TOPIC  "$aws/things/esp32-01/shadow/update"
#define COMMAND_TOPIC        "devices/esp32-01/cmd"

// Sensors
#define DHT_PIN 4
#define DHT_TYPE DHT22
#define MOISTURE_PIN 34

DHT dht(DHT_PIN, DHT_TYPE);
WiFiClientSecure net;
PubSubClient client(net);

unsigned long lastPublish = 0;
const unsigned long PUBLISH_INTERVAL = 30000; // 30 seconds

void messageHandler(char* topic, byte* payload, unsigned int length) {
  StaticJsonDocument<256> doc;
  deserializeJson(doc, payload, length);
  const char* action = doc["action"];
  if (action && strcmp(action, "reset") == 0) {
    Serial.println("Received reset command — restarting...");
    ESP.restart();
  }
}

void connectWifi() {
  Serial.printf("Connecting to WiFi: %s\n", WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.printf("\nWiFi connected: %s\n", WiFi.localIP().toString().c_str());

  // Sync NTP for real wall-clock timestamps
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  Serial.print("Waiting for NTP sync");
  time_t now = time(nullptr);
  while (now < 1609459200) { // 2021-01-01 — sanity check
    delay(500);
    Serial.print(".");
    now = time(nullptr);
  }
  Serial.printf("\nNTP synced: %ld\n", (long)now);
}

void connectAWS() {
  net.setCACert(AWS_CERT_CA);
  net.setCertificate(AWS_CERT_CRT);
  net.setPrivateKey(AWS_CERT_PRIVATE);
  client.setServer(AWS_ENDPOINT, 8883);
  client.setCallback(messageHandler);

  Serial.printf("Connecting to AWS IoT: %s\n", AWS_ENDPOINT);
  while (!client.connected()) {
    if (client.connect(THING_NAME)) {
      Serial.println("Connected to AWS IoT Core");
      client.subscribe(COMMAND_TOPIC);
      Serial.printf("Subscribed to: %s\n", COMMAND_TOPIC);
    } else {
      Serial.printf("MQTT connect failed, rc=%d — retrying...\n", client.state());
      delay(1000);
    }
  }
}

void publishShadow(float humidity, int moisture) {
  StaticJsonDocument<256> doc;
  JsonObject state = doc.createNestedObject("state");
  JsonObject reported = state.createNestedObject("reported");
  reported["humidity"] = humidity;
  reported["moisture"] = moisture;
  reported["timestamp"] = (unsigned long)time(nullptr);

  char buf[256];
  serializeJson(doc, buf);
  client.publish(SHADOW_UPDATE_TOPIC, buf);
  Serial.printf("Published shadow: humidity=%.1f%%, moisture=%d%%\n",
                humidity, moisture);
}

void setup() {
  Serial.begin(115200);
  dht.begin();
  connectWifi();
  connectAWS();
}

void loop() {
  if (!client.connected()) {
    connectAWS();
  }
  client.loop();

  unsigned long now = millis();
  if (now - lastPublish >= PUBLISH_INTERVAL) {
    float humidity = dht.readHumidity();
    // Map ADC 0-4095 → moisture 0 (dry) to 100 (wet); sensor reads high when dry
    int moisture = map(analogRead(MOISTURE_PIN), 0, 4095, 100, 0);

    if (!isnan(humidity)) {
      publishShadow(humidity, moisture);
    } else {
      Serial.println("DHT read failed — check wiring");
    }
    lastPublish = now;
  }
}
