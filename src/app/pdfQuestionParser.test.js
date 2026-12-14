import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestionText } from './pdfQuestionParser.js';

test('parses numbered questions with A-D options and an answer key', () => {
  const parsed = parseQuestionText(`1. What is 2 + 2?
A) Three
B) Four
C) Five
D) Six
2) What is 3 + 3? (A) Five (B) Six (C) Seven (D) Eight
Answer key: 1-B, 2-B`);

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].text, 'What is 2 + 2?');
  assert.deepEqual(parsed[0].options, ['Three', 'Four', 'Five', 'Six']);
  assert.equal(parsed[0].correctIndex, 1);
  assert.equal(parsed[1].correctIndex, 1);
  assert.equal(parsed[0].warning, '');
});

test('marks missing answer keys and incomplete options for review', () => {
  const [parsed] = parseQuestionText(`Q1. Which number is even?
A. One
B. Two
D. Four`);

  assert.deepEqual(parsed.options, ['One', 'Two', '', 'Four']);
  assert.equal(parsed.correctIndex, -1);
  assert.match(parsed.warning, /four A–D options/);
});

test('returns no candidates for unnumbered question text', () => {
  assert.deepEqual(parseQuestionText('A question without a number.'), []);
});
