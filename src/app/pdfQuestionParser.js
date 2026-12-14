const questionStart = /^(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.):]\s*(.*)$/i;
const optionMarker = /(?:^|\s)(?:\(([A-D])\)|([A-D])[).:])\s*/gi;
const inlineAnswer = /^(?:correct\s+)?(?:answer|ans)\s*[:.)-]\s*([A-D])\b/i;
const answerPair = /\b(\d{1,3})\s*(?:[-:.)]\s*)?([A-D])\b/gi;

function readAnswerKey(line, answers) {
  answerPair.lastIndex = 0;
  let match;
  while ((match = answerPair.exec(line))) {
    answers.set(Number(match[1]), match[2].toUpperCase().charCodeAt(0) - 65);
  }
}

function parseQuestion(block, answerKey) {
  const text = block.lines.join(' ').replace(/\s+/g, ' ').trim();
  optionMarker.lastIndex = 0;
  const markers = [];
  let match;
  while ((match = optionMarker.exec(text))) {
    markers.push({
      letter: (match[1] || match[2]).toUpperCase(),
      start: match.index,
      end: optionMarker.lastIndex,
    });
  }

  const options = ['', '', '', ''];
  for (let index = 0; index < markers.length; index++) {
    const marker = markers[index];
    const optionIndex = marker.letter.charCodeAt(0) - 65;
    const end = markers[index + 1]?.start ?? text.length;
    if (optionIndex >= 0 && optionIndex < options.length) {
      options[optionIndex] = text.slice(marker.end, end).trim();
    }
  }

  const firstOption = markers[0]?.start ?? text.length;
  const questionText = text.slice(0, firstOption).trim();
  const labelsAreComplete = markers.length === 4
    && markers.every((item, index) => item.letter === String.fromCharCode(65 + index));
  const warning = !questionText
    ? 'Could not identify the question text.'
    : !labelsAreComplete || options.some(option => !option)
      ? 'Could not identify all four A–D options. Review and complete them.'
      : '';

  return {
    number: block.number,
    text: questionText,
    options,
    correctIndex: block.correctIndex ?? answerKey.get(block.number) ?? -1,
    warning,
  };
}

export function parseQuestionText(source) {
  const blocks = [];
  const answerKey = new Map();
  let readingAnswerKey = false;
  let current = null;

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^(?:answer\s*key|answers)\b/i.test(line)) {
      readingAnswerKey = true;
      readAnswerKey(line, answerKey);
      continue;
    }

    const start = line.match(questionStart);
    if (start) {
      readingAnswerKey = false;
      current = { number: Number(start[1]), lines: [start[2]], correctIndex: null };
      blocks.push(current);
      continue;
    }

    if (readingAnswerKey) {
      readAnswerKey(line, answerKey);
      continue;
    }

    const answer = line.match(inlineAnswer);
    if (answer && current) {
      current.correctIndex = answer[1].toUpperCase().charCodeAt(0) - 65;
      continue;
    }

    if (current) current.lines.push(line);
  }

  return blocks.map(block => parseQuestion(block, answerKey));
}
