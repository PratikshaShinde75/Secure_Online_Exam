import assert from 'node:assert/strict';
import test from 'node:test';
import { fixWebmDuration } from './webm.js';

const encodeElement = (id, body) => Buffer.concat([
  Buffer.from(id, 'hex'),
  Buffer.from([0x80 | body.length]),
  body,
]);

function makeWebm(durationPayload = null) {
  const timecodeScale = encodeElement('2ad7b1', Buffer.from([0x0f, 0x42, 0x40]));
  const info = encodeElement('1549a966', Buffer.concat([
    timecodeScale,
    ...(durationPayload ? [encodeElement('4489', durationPayload)] : []),
  ]));
  const ebmlHeader = encodeElement('1a45dfa3', Buffer.from([0x42, 0x86, 0x81, 0x01]));
  const segmentHeader = Buffer.from('1853806701ffffffffffffff', 'hex');
  return Buffer.concat([ebmlHeader, segmentHeader, info, encodeElement('1f43b675', Buffer.from([0x00]))]);
}

function getDuration(buffer) {
  const infoId = Buffer.from('1549a966', 'hex');
  const durationId = Buffer.from('4489', 'hex');
  const infoOffset = buffer.indexOf(infoId);
  assert.notEqual(infoOffset, -1);
  const infoSize = buffer[infoOffset + infoId.length] & 0x7f;
  let offset = infoOffset + infoId.length + 1;
  const infoEnd = offset + infoSize;
  while (offset < infoEnd) {
    if (buffer.subarray(offset, offset + durationId.length).equals(durationId)) {
      const size = buffer[offset + durationId.length] & 0x7f;
      const payload = buffer.subarray(offset + durationId.length + 1, offset + durationId.length + 1 + size);
      return size === 4 ? payload.readFloatBE() : payload.readDoubleBE();
    }
    const idWidth = buffer[offset] >= 0x40 ? 2 : 3;
    const sizeOffset = offset + idWidth;
    const sizeWidth = buffer[sizeOffset] >= 0x80 ? 1 : 2;
    const size = sizeWidth === 1
      ? buffer[sizeOffset] & 0x7f
      : ((buffer[sizeOffset] & 0x3f) << 8) | buffer[sizeOffset + 1];
    offset = sizeOffset + sizeWidth + size;
  }
  return null;
}

test('adds duration metadata to WebM recordings that omit it', () => {
  const fixed = fixWebmDuration(makeWebm(), 2500);
  assert.equal(getDuration(fixed), 2500);
});

test('updates existing WebM duration metadata', () => {
  const existingDuration = Buffer.alloc(8);
  existingDuration.writeDoubleBE(0);
  const fixed = fixWebmDuration(makeWebm(existingDuration), 1250);
  assert.equal(getDuration(fixed), 1250);
});
