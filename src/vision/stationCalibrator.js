// Collects station-marker detections while the phone is still, then calibrates once and keeps the
// result frozen (the station is fixed during evaluation, §4.3). Also notices when the station
// marker no longer sits where it was calibrated, which means the phone or station has moved.
import { averageCorners, calibrateFromMarker, focalFromHomography, homography, markerCornerModel } from './cameraCalibration.js';

export const CALIBRATION_SAMPLES = 10; // ≈1 s at 10 Hz detection
const SENSOR_MISFIT_PX = 3; // mean reprojection error above which the tilt sensor is doubted
const MOVED_PX = 4; // mean corner drift that invalidates the calibration

const drift = (a, b) => a.reduce((s, p, i) => s + Math.hypot(p.x - b[i].x, p.y - b[i].y), 0) / a.length;

/**
 * station: { id, size, height }. Settings are read on every call so the UI can change them:
 * getIntrinsics() → { fx, fy, cx, cy } (factory calibration), getUp() → floor-up in camera coords or null,
 * estimateFocal: true = derive focal length from the station marker instead of getIntrinsics().
 */
export function createStationCalibrator(station) {
  let samples = [];
  let status = { state: 'waiting', progress: 0 };
  const calibrator = {
    get status() { return status; },
    reset() { samples = []; status = { state: 'waiting', progress: 0 }; return status; },
    configure(nextStation) { station = { ...nextStation }; return calibrator.reset(); },
    /** Feed one frame's detections; returns the (possibly unchanged) status. */
    push(markers, { getIntrinsics, getUp, estimateFocal }) {
      const seen = markers.find((m) => m.id === station.id);
      if (status.state === 'ready' || status.state === 'moved') {
        if (seen) {
          const moved = drift(seen.corners, status.corners) > MOVED_PX;
          if (moved !== (status.state === 'moved')) status = { ...status, state: moved ? 'moved' : 'ready' };
        }
        return status;
      }
      if (!seen) return status;
      samples.push(seen.corners);
      if (samples.length < CALIBRATION_SAMPLES) { status = { state: 'collecting', progress: samples.length / CALIBRATION_SAMPLES }; return status; }

      const corners = averageCorners(samples);
      samples = [];
      let K = getIntrinsics();
      if (estimateFocal) {
        const focal = focalFromHomography(homography(markerCornerModel(station.size), corners), K.cx, K.cy, station.size);
        if (!focal.ok) { status = { state: 'failed', reason: focal.reason }; return status; }
        // Phone cameras range from about 0.4 (ultra-wide) to 1.2 × the image's long side.
        const ratio = focal.f / (2 * Math.max(K.cx, K.cy));
        if (ratio < 0.3 || ratio > 1.6) { status = { state: 'failed', reason: 'The estimated focal length is implausible. Hold still, move closer to the station marker, or enter the focal length yourself.' }; return status; }
        K = { ...K, fx: focal.f, fy: focal.f };
      }
      const solve = (upInCamera) => calibrateFromMarker(corners, { markerSize: station.size, markerHeight: station.height, K, upInCamera });
      let up = getUp(), cal = solve(up);
      // A tilt sensor that contradicts what the camera sees (wrong axes, uncalibrated) is not used.
      if (up && (!cal.ok || cal.reprojectionPx > SENSOR_MISFIT_PX)) {
        const alone = solve(null);
        if (alone.ok && (!cal.ok || alone.reprojectionPx < cal.reprojectionPx / 3)) { up = null; cal = alone; }
      }
      // The solver also falls back to the marker when the sensor's direction is impossible.
      if (up && cal.ok && up.reduce((sum, v, i) => sum + v * cal.R[i][2], 0) < 0.99) up = null;
      status = cal.ok
        ? { state: 'ready', cal, corners, usedGravity: Boolean(up), focalSource: estimateFocal ? 'estimated' : 'known' }
        : { state: 'failed', reason: cal.reason };
      return status;
    },
  };
  return calibrator;
}
