// Unit tests for the safety logic layer. Run with: npm test
import assert from 'node:assert/strict';
import { crossedLowBattery, distanceMeters, geofenceTransition, isInside } from '../src/lib/geo.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('Safety logic tests');

test('haversine: 0.01° latitude ≈ 1112 m', () => {
  const d = distanceMeters(28.0, 77.0, 28.01, 77.0);
  assert.ok(Math.abs(d - 1112) < 2, `got ${d}`);
});

test('haversine: Delhi → Mumbai ≈ 1150 km', () => {
  const d = distanceMeters(28.6139, 77.209, 19.076, 72.8777);
  assert.ok(Math.abs(d - 1150_000) < 15_000, `got ${d}`);
});

test('point inside / outside circular zone', () => {
  const zone = { lat: 28.6692, lng: 77.2535, radius_m: 200 };
  assert.equal(isInside(zone, 28.6692, 77.2535), true);
  assert.equal(isInside(zone, 28.6700, 77.2535), true);   // ~89 m away
  assert.equal(isInside(zone, 28.6730, 77.2535), false);  // ~423 m away
});

test('geofence: first evaluation never alerts', () => {
  assert.equal(geofenceTransition(undefined, true), null);
  assert.equal(geofenceTransition(undefined, false), null);
});

test('geofence: outside → inside = enter, inside → outside = exit', () => {
  assert.equal(geofenceTransition(false, true), 'enter');
  assert.equal(geofenceTransition(true, false), 'exit');
});

test('geofence: no repeated alerts while state unchanged', () => {
  assert.equal(geofenceTransition(true, true), null);
  assert.equal(geofenceTransition(false, false), null);
});

test('low battery: alerts only when crossing below 20%', () => {
  assert.equal(crossedLowBattery(50, 19), true);
  assert.equal(crossedLowBattery(null, 10), true);
  assert.equal(crossedLowBattery(19, 15), false); // already low, no repeat
  assert.equal(crossedLowBattery(30, 25), false);
  assert.equal(crossedLowBattery(30, null), false);
});

console.log(`\n${passed} tests passed`);
