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
// 6 = SOLYX 14 (3 values + padding)
//    SDI-12 Address 1  2  3  4  5  6 ...
var SENSOR_CONFIG = [6, 6, 6, 0, 0, 0];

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

// --- KEEP YOUR EXISTING HELPER FUNCTIONS BELOW ---
function getSensorPayloadLength(sensorType) {
    if (sensorType === 1 || sensorType === 4 || sensorType === 6) return 8;
    if (sensorType === 2 || sensorType === 3 || sensorType === 5) return 6;
    return 0;
}

function parseSpecificSensor(sensorType, sdiAddress, ptr, dataBytes, result, multiSensor) {
    if (sensorType === 1 && ptr + 8 <= dataBytes.length) {
        var h_depth = readInt16(dataBytes, ptr); ptr += 2;
        var h_temp = readInt16(dataBytes, ptr); ptr += 2;
        var h_cond = readUint32(dataBytes, ptr); ptr += 4;
        var h_pfx = multiSensor ? "HYDROS21_" + sdiAddress + "_" : "";
        result[h_pfx + "depth_mm"] = h_depth;
        result[h_pfx + "temperature_C"] = h_temp / 10;
        result[h_pfx + "conductivity_uS_cm"] = h_cond;
    }
    else if (sensorType === 2 && ptr + 6 <= dataBytes.length) {
        var t12_vwc = readUint16(dataBytes, ptr); ptr += 2;
        var t12_temp = readInt16(dataBytes, ptr); ptr += 2;
        var t12_ec = readUint16(dataBytes, ptr); ptr += 2;
        var t12_pfx = multiSensor ? "TEROS12_" + sdiAddress + "_" : "";
        result[t12_pfx + "VWC_m3_m3"] = t12_vwc / 1000;
        result[t12_pfx + "temperature_C"] = t12_temp / 10;
        result[t12_pfx + "bulk_EC_uS_cm"] = t12_ec;
    }
    else if (sensorType === 3 && ptr + 6 <= dataBytes.length) {
        var t21_matric = readInt32(dataBytes, ptr); ptr += 4;
        var t21_temp = readInt16(dataBytes, ptr); ptr += 2;
        var t21_pfx = multiSensor ? "TEROS21_" + sdiAddress + "_" : "";
        result[t21_pfx + "matric_potential_kPa"] = t21_matric / 10;
        result[t21_pfx + "temperature_C"] = t21_temp / 10;
    }
    else if (sensorType === 4 && ptr + 8 <= dataBytes.length) {
        var s14_dielectric = readUint16(dataBytes, ptr); ptr += 2;
        var s14_temp = readInt16(dataBytes, ptr); ptr += 2;
        var s14_ec = readUint16(dataBytes, ptr); ptr += 2;
        var s14_vwc = readUint16(dataBytes, ptr); ptr += 2;
        var s14_pfx = multiSensor ? "SOLYX14_" + sdiAddress + "_" : "";
        result[s14_pfx + "dielectric_permittivity"] = s14_dielectric / 100;
        result[s14_pfx + "temperature_C"] = s14_temp / 10;
        result[s14_pfx + "bulk_EC_uS_cm"] = s14_ec;
        result[s14_pfx + "VWC_m3_m3"] = s14_vwc / 1000;
    }
    else if (sensorType === 5 && ptr + 6 <= dataBytes.length) {
        var s14c_vwc = readUint16(dataBytes, ptr); ptr += 2;
        var s14c_temp = readInt16(dataBytes, ptr); ptr += 2;
        var s14c_ec = readUint16(dataBytes, ptr); ptr += 2;
        var s14c_pfx = multiSensor ? "SOLYX14_" + sdiAddress + "_" : "";
        result[s14c_pfx + "VWC_m3_m3"] = s14c_vwc / 1000;
        result[s14c_pfx + "temperature_C"] = s14c_temp / 10;
        result[s14c_pfx + "bulk_EC_uS_cm"] = s14c_ec;
    }
    else if (sensorType === 6 && ptr + 8 <= dataBytes.length) {
        // Same layout as type 4, but the fourth 2-byte slot is padding (skipped, no VWC output).
        var s14p_dielectric = readUint16(dataBytes, ptr); ptr += 2;
        var s14p_temp = readInt16(dataBytes, ptr); ptr += 2;
        var s14p_ec = readUint16(dataBytes, ptr); ptr += 2;
        ptr += 2; // padding
        var s14p_pfx = multiSensor ? "SOLYX14_" + sdiAddress + "_" : "";
        result[s14p_pfx + "dielectric_permittivity"] = s14p_dielectric / 100;
        result[s14p_pfx + "temperature_C"] = s14p_temp / 10;
        result[s14p_pfx + "bulk_EC_uS_cm"] = s14p_ec;
    }
    return ptr;
}

function readInt16(bytes, offset) { var val = (bytes[offset] << 8) | bytes[offset + 1]; return (val & 0x8000) ? val - 0x10000 : val; }
function readUint16(bytes, offset) { return (bytes[offset] << 8) | bytes[offset + 1]; }
function readInt32(bytes, offset) { return (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]; }
function readUint32(bytes, offset) { return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0; }
function decodeUplinkV3(input) { return decodeUplink(input); }
