// Test fixture (moved from code/src/ on 2026-12-17): an older, table-driven version of the lab formatter. tests-core.js
// checks that the generated node formatter decodes exactly like it. Not used by the app; the real one is code/src/formatter-master.js.
/**
 * TTN V3 Consolidated Decoder - Multi-SDI-12 BYTE MODE
 * Handles:
 * - FPort 2: Standard multiplexed byte payload
 * - FPort 3 & 6: Historical datalog (Auto-loops through batched records)
 * - FPort 5: Device config/status
 * - FPort 100: Debug string
 *
 * CONFIGURATION:
 * Edit SENSOR_CONFIG below to match the sensors connected to your Dragino node.
 * Each index corresponds to SDI-12 address 1–6. Use:
 * 0 = Empty slot (no sensor)
 * 1 = HYDROS 21  → depth_mm (int16), temperature_C (int16/10), conductivity_uS_cm (uint32)
 * 2 = TEROS 12   → VWC_m3_m3 (uint16/1000), temperature_C (int16/10), bulk_EC_uS_cm (uint32)
 * 3 = TEROS 21   → matric_potential_kPa (int32/10), temperature_C (int16/10)
 * 4 = SOLYX 14   → dielectric_permittivity (uint16/100), temperature_C (int16/10), bulk_EC_uS_cm (uint16), VWC_m3_m3 (uint16/1000) [8 bytes]
 * 5 = SOLYX 14   → (Compact 6-byte) VWC_m3_m3 (uint16/1000), temperature_C (int16/10), bulk_EC_uS_cm (uint16)
 * 6 = SOLYX 14   → (3 values + 2 padding bytes) dielectric_permittivity (uint16/100), temperature_C (int16/10), bulk_EC_uS_cm (uint16) [8 bytes]
 *                  Use this when the node is configured AT+DATACONVx=1,2+2,2+3,2+4,2 but the sensor
 *                  returns only three numbers, so the fourth 2-byte slot is always zero padding.
 *
 * Types with a text key (for example "TER12") were learned from a real sensor by the setup tool;
 * their fields are listed in SENSOR_TYPES below.
 *
 * OUTPUT FIELD NAMING:
 * - If only ONE sensor is active, output fields are named without a prefix,
 *   e.g. "depth_mm", "temperature_C", "conductivity_uS_cm", "dielectric_permittivity".
 * - If MORE THAN ONE sensor is active, a prefix with the sensor type and SDI-12
 *   address is added to avoid collisions,
 *   e.g. "HYDROS21_1_depth_mm", "TEROS12_2_VWC_m3_m3", "SOLYX14_3_dielectric_permittivity".
 */

// --- CONFIGURE YOUR SENSOR SETUP HERE ---
// Define the sensor type for each SDI-12 address (1 through 6).
// 0 = Empty, 1 = HYDROS 21, 2 = TEROS 12, 3 = TEROS 21, 4 = SOLYX 14 (8-byte), 5 = SOLYX 14 (6-byte compact),
// 6 = SOLYX 14 (3 values + padding), "TEXT" = a learned type in SENSOR_TYPES
//    SDI-12 Address 1  2  3  4  5  6 ...
var SENSOR_CONFIG = [6, 6, 6, 0, 0, 0];

// --- SENSOR TYPES ---
// Built-in types 1-6 (same output names as before). Types added by the setup tool's "learn"
// step are appended between the GENERATED markers with a text key (for example "TER12").
var SENSOR_TYPES = {
    1: { prefix: "HYDROS21", fields: [
        { name: "depth_mm", bytes: 2, signed: true, div: 1 },
        { name: "temperature_C", bytes: 2, signed: true, div: 10 },
        { name: "conductivity_uS_cm", bytes: 4, signed: false, div: 1 }] },
    2: { prefix: "TEROS12", fields: [
        { name: "VWC_m3_m3", bytes: 2, signed: false, div: 1000 },
        { name: "temperature_C", bytes: 2, signed: true, div: 10 },
        { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 }] },
    3: { prefix: "TEROS21", fields: [
        { name: "matric_potential_kPa", bytes: 4, signed: true, div: 10 },
        { name: "temperature_C", bytes: 2, signed: true, div: 10 }] },
    4: { prefix: "SOLYX14", fields: [
        { name: "dielectric_permittivity", bytes: 2, signed: false, div: 100 },
        { name: "temperature_C", bytes: 2, signed: true, div: 10 },
        { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 },
        { name: "VWC_m3_m3", bytes: 2, signed: false, div: 1000 }] },
    5: { prefix: "SOLYX14", fields: [
        { name: "VWC_m3_m3", bytes: 2, signed: false, div: 1000 },
        { name: "temperature_C", bytes: 2, signed: true, div: 10 },
        { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 }] },
    6: { prefix: "SOLYX14", fields: [
        { name: "dielectric_permittivity", bytes: 2, signed: false, div: 100 },
        { name: "temperature_C", bytes: 2, signed: true, div: 10 },
        { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 },
        { pad: true, bytes: 2 }] }
    // @@GENERATED-TYPES@@
};

// --- CONFIGURE YOUR PAYLOAD MODE ---
// "MULTIPLEXED" =  AT+DATAUP=0 // One long payload with all sensors combined sequentially
// "INDIVIDUAL"  = AT+DATAUP=1 // Separate payloads per sensor, with the SDI-12 address embedded at Byte 4

var PAYLOAD_MODE = "MULTIPLEXED";

function decodeUplink(input) {
    var bytes = input.bytes;
    var port = input.fPort;

    // --- 1. CONFIGURATION PORT (5) ---
    if (port === 5) {
        var decoded = {};
        var sensor = bytes[0] === 0x17 ? "SDI12-LB" : "UNKNOWN";
        var freq_map = ["UNKNOWN", "EU868", "US915", "IN865", "AU915", "KZ865", "RU864", "AS923", "AS923_1", "AS923_2", "AS923_3", "CN470", "EU433", "KR920", "MA869", "AS923_4"];

        decoded.SENSOR_MODEL = sensor;
        decoded.FIRMWARE_VERSION = (bytes[1] & 0x0f) + "." + ((bytes[2] >> 4) & 0x0f) + "." + (bytes[2] & 0x0f);
        decoded.FREQUENCY_BAND = freq_map[bytes[3]] || "UNKNOWN";
        decoded.SUB_BAND = (bytes[4] === 0xff) ? "NULL" : bytes[4].toString();
        decoded.BAT = (bytes[5] << 8 | bytes[6]) / 1000;
        return { data: decoded };
    }

    // --- 2. DEBUG PORT (100) ---
    if (port === 100) {
        var text = "";
        for (var m = 0; m < bytes.length; m++) {
            text += String.fromCharCode(bytes[m]);
        }
        return { data: { datas_sum: text } };
    }

    // --- 3. MAIN DATA PORT (2) & HISTORICAL (3/6) ---
    if (port === 2 || port === 3 || port === 6) {
        var result = {};
        var warnings = [];

        if (port === 2) {
            var parsed = parseSensorData(bytes);
            return {
                data: parsed.data,
                warnings: parsed.warnings
            };
        }

        // Historical Datalog logic
        var i = 0;
        var recordCount = 1;
        while (i < bytes.length) {
            var ts = readUint32(bytes, i);
            var len = bytes[i + 4];
            var dataStart = i + 5;
            if (dataStart + len <= bytes.length) {
                var payloadChunk = bytes.slice(dataStart, dataStart + len);
                var parsedRecord = parseSensorData(payloadChunk);
                parsedRecord.data.timestamp_unix = ts;
                var recordKey = "record_" + recordCount.toString().padStart(2, "0");
                result[recordKey] = parsedRecord.data;
                // Combine warnings from chunks if any
                if (parsedRecord.warnings.length > 0) warnings = warnings.concat(parsedRecord.warnings);
            }
            i += (5 + len);
            recordCount++;
        }
        return { data: result, warnings: warnings };
    }

    return { errors: ["Unknown FPort: " + port] };
}

// --- CORE PARSING LOGIC ---
function parseSensorData(dataBytes) {
    var sensorData = {};
    var warnings = [];
    if (dataBytes.length < 3) return { data: sensorData, warnings: ["Payload too short"] };

    sensorData.BatV = readUint16(dataBytes, 0) / 1000;
    sensorData.status = dataBytes[2];

    var expectedMultiplexedLength = 3;
    var activeSensorsCount = 0;
    for (var i = 0; i < SENSOR_CONFIG.length; i++) {
        expectedMultiplexedLength += getSensorPayloadLength(SENSOR_CONFIG[i]);
        if (SENSOR_CONFIG[i] !== 0) activeSensorsCount++;
    }
    var multiSensor = activeSensorsCount > 1;

    var actualMode = PAYLOAD_MODE;
    if (PAYLOAD_MODE === "MULTIPLEXED") {
        if (dataBytes.length < expectedMultiplexedLength) {
            actualMode = "INDIVIDUAL";
            warnings.push("Config mismatch: Payload too short for MULTIPLEXED mode. Interpreting as INDIVIDUAL mode.");
        } else if (dataBytes.length > expectedMultiplexedLength) {
            warnings.push("Config mismatch: Payload longer than expected for MULTIPLEXED mode. Possible misconfiguration or extra sensors.");
        }
    }

    // --- Zero detection logic ---
    var sensorZeroFlags = [];
    var allSensorsZero = true;
    var sensorValues = [];

    if (actualMode === "INDIVIDUAL" && dataBytes.length >= 5) {
        var arrayIndex = dataBytes[4];
        var sdiAddress = arrayIndex + 1;
        var sensorType = SENSOR_CONFIG[arrayIndex];

        if (sensorType !== 0) {
            // Check if all bytes for this sensor are zero
            var sensorLen = getSensorPayloadLength(sensorType);
            var zero = true;
            for (var z = 0; z < sensorLen && (5 + z) < dataBytes.length; z++) {
                if (dataBytes[5 + z] !== 0) zero = false;
            }
            if (zero) {
                warnings.push("Warning: Sensor at address " + sdiAddress + " returned all zero values.");
            }
        }

        parseSpecificSensor(sensorType, sdiAddress, 5, dataBytes, sensorData, multiSensor);

        // --- THE ADJUSTMENT ---
        var missing = [];
        for (var m = 0; m < SENSOR_CONFIG.length; m++) {
            if (SENSOR_CONFIG[m] !== 0 && m !== arrayIndex) missing.push(m + 1);
        }
        if (missing.length > 0) {
            warnings.push("Single-channel uplink. Waiting on channels: " + missing.join(", "));
        }
    } else {
        var ptr = 3;
        var sensorIdx = 0;
        for (var idx = 0; idx < SENSOR_CONFIG.length; idx++) {
            if (SENSOR_CONFIG[idx] === 0) continue;
            var sensorType = SENSOR_CONFIG[idx];
            var sensorLen = getSensorPayloadLength(sensorType);
            var zero = true;
            for (var z = 0; z < sensorLen && (ptr + z) < dataBytes.length; z++) {
                if (dataBytes[ptr + z] !== 0) zero = false;
            }
            sensorZeroFlags.push(zero);
            // For all sensors zero check
            for (var z = 0; z < sensorLen && (ptr + z) < dataBytes.length; z++) {
                sensorValues.push(dataBytes[ptr + z]);
            }
            if (zero) {
                warnings.push("Warning: Sensor at address " + (idx + 1) + " returned all zero values.");
            }
            ptr = parseSpecificSensor(sensorType, idx + 1, ptr, dataBytes, sensorData, multiSensor);
            sensorIdx++;
        }
        // Check if ALL sensors are zero (excluding battery and status)
        if (sensorValues.length > 0 && sensorValues.every(function (v) { return v === 0; })) {
            warnings.push("Warning: ALL sensors returned zero values.");
        }
    }

    return { data: sensorData, warnings: warnings };
}

// --- SENSOR DECODING (table-driven) ---
// Each type lists its fields in payload order. bytes: 1-4 (big-endian, as AT+DATACONV sends them);
// signed: two's complement; div: divide the raw integer by this (DATACONV drops the decimal point);
// pad: bytes that carry no value (skipped). Field output names: <prefix>_<address>_<name> when more
// than one sensor is active, otherwise just <name>.
function getSensorPayloadLength(sensorType) {
    var t = SENSOR_TYPES[sensorType];
    if (!t) return 0;
    var n = 0;
    for (var i = 0; i < t.fields.length; i++) n += t.fields[i].bytes;
    return n;
}

function parseSpecificSensor(sensorType, sdiAddress, ptr, dataBytes, result, multiSensor) {
    var t = SENSOR_TYPES[sensorType];
    if (!t || ptr + getSensorPayloadLength(sensorType) > dataBytes.length) return ptr;
    var pfx = multiSensor ? t.prefix + "_" + sdiAddress + "_" : "";
    for (var i = 0; i < t.fields.length; i++) {
        var f = t.fields[i];
        if (!f.pad) {
            var raw = readBytes(dataBytes, ptr, f.bytes, f.signed);
            result[pfx + f.name] = f.div && f.div !== 1 ? raw / f.div : raw;
        }
        ptr += f.bytes;
    }
    return ptr;
}

function readBytes(bytes, offset, n, signed) {
    var v = 0;
    for (var i = 0; i < n; i++) v = v * 256 + bytes[offset + i];
    if (signed && v >= Math.pow(2, 8 * n - 1)) v -= Math.pow(2, 8 * n);
    return v;
}

function readInt16(bytes, offset) { var val = (bytes[offset] << 8) | bytes[offset + 1]; return (val & 0x8000) ? val - 0x10000 : val; }
function readUint16(bytes, offset) { return (bytes[offset] << 8) | bytes[offset + 1]; }
function readInt32(bytes, offset) { return (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]; }
function readUint32(bytes, offset) { return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0; }
function decodeUplinkV3(input) { return decodeUplink(input); }
