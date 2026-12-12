function mergeSorted(left, right, output) {
  let leftIndex = 0;
  let rightIndex = 0;
  let outputIndex = 0;

  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] <= right[rightIndex]) {
      output[outputIndex++] = left[leftIndex++];
    } else {
      output[outputIndex++] = right[rightIndex++];
    }
  }

  while (leftIndex < left.length) {
    output[outputIndex++] = left[leftIndex++];
  }
  while (rightIndex < right.length) {
    output[outputIndex++] = right[rightIndex++];
  }

  return output;
}

function mergeSortedWithCounts(left, right, output) {
  let leftIndex = 0;
  let rightIndex = 0;
  let outputIndex = 0;
  let comparisons = 0;

  while (leftIndex < left.length && rightIndex < right.length) {
    comparisons++;
    if (left[leftIndex] <= right[rightIndex]) {
      output[outputIndex++] = left[leftIndex++];
    } else {
      output[outputIndex++] = right[rightIndex++];
    }
  }

  const remaining = (left.length - leftIndex) + (right.length - rightIndex);
  while (leftIndex < left.length) {
    output[outputIndex++] = left[leftIndex++];
  }
  while (rightIndex < right.length) {
    output[outputIndex++] = right[rightIndex++];
  }

  return { comparisons, remaining, writes: outputIndex };
}

function countCrossInversions(left, right) {
  let rightIndex = 0;
  let inversions = 0;

  for (let leftIndex = 0; leftIndex < left.length; leftIndex++) {
    const leftValue = left[leftIndex];
    while (rightIndex < right.length && right[rightIndex] < leftValue) {
      rightIndex++;
    }
    inversions += rightIndex;
  }

  return inversions;
}

function countCrossInversionsByPairs(left, right) {
  let inversions = 0;

  for (let leftIndex = 0; leftIndex < left.length; leftIndex++) {
    const leftValue = left[leftIndex];
    for (let rightIndex = 0; rightIndex < right.length; rightIndex++) {
      if (right[rightIndex] < leftValue) {
        inversions++;
      }
    }
  }

  return inversions;
}

function hasValidMergeInputs(left, right, m) {
  const valueLimit = 2 * m;

  for (const input of [left, right]) {
    if (!(input instanceof Uint32Array) || input.length !== m) {
      return false;
    }

    for (let index = 0; index < input.length; index++) {
      const value = input[index];
      if (value >= valueLimit || (index > 0 && input[index - 1] >= value)) {
        return false;
      }
    }
  }

  return true;
}

function isExpectedMergeOutput(output, m) {
  if (!(output instanceof Uint32Array) || output.length !== 2 * m) {
    return false;
  }

  for (let index = 0; index < output.length; index++) {
    if (output[index] !== index) {
      return false;
    }
  }

  return true;
}


const SEED = 20261213;
const MIB = 1024 * 1024;
const UNWRITTEN = 0xffffffff;
const SIZE_LIMIT_MS = 60_000;
const TOTAL_LIMIT_MS = 300_000;

function makeConditions(m, blockSizes) {
  const conditions = [];
  for (const b of blockSizes) {
    const left = new Uint32Array(m);
    const right = new Uint32Array(m);
    for (let start = 0; start < 2 * m; start += 4 * b) {
      const index = start / 2;
      for (let offset = 0; offset < b; offset++) {
        left[index + offset] = start + offset;
        left[index + b + offset] = start + 3 * b + offset;
      }
      for (let offset = 0; offset < 2 * b; offset++) {
        right[index + offset] = start + b + offset;
      }
    }
    conditions.push(
      { name: `m=${m},b=${b},tail=L`, b, tail: 'L', left, right },
      { name: `m=${m},b=${b},tail=R`, b, tail: 'R', left: right, right: left },
    );
  }
  return conditions;
}

function makeTrialOrders(conditions) {
  const shuffled = conditions.slice();
  let state = SEED;
  for (let i = shuffled.length - 1; i > 0; i--) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    const j = state % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const rotations = shuffled.map((_, offset) =>
    shuffled.slice(offset).concat(shuffled.slice(0, offset)),
  );
  return rotations.concat(rotations.map((order) => order.slice().reverse()));
}

function checkCondition(condition, output, m, usePairReference) {
  const { b, left, right } = condition;
  if (!hasValidMergeInputs(left, right, m)) {
    return { reason: 'invalid-input' };
  }
  const inversions = countCrossInversions(left, right);
  const expected = m * m / 2;
  if (inversions !== expected) {
    return { reason: 'unexpected-inversion-count', values: { inversions, expected } };
  }
  if (usePairReference) {
    const pairCount = countCrossInversionsByPairs(left, right);
    if (pairCount !== inversions) {
      return { reason: 'inversion-reference-mismatch', values: { inversions, pairCount } };
    }
  }

  output.fill(UNWRITTEN);
  const counts = mergeSortedWithCounts(left, right, output);
  if (!counts || counts.comparisons !== 2 * m - b ||
      counts.remaining !== b || counts.writes !== 2 * m) {
    return { reason: 'unexpected-merge-counts', values: { inversions, counts } };
  }
  if (!isExpectedMergeOutput(output, m)) {
    return { reason: 'incorrect-counted-output', values: { inversions, counts } };
  }
  output.fill(UNWRITTEN);
  if (mergeSorted(left, right, output) !== output || !isExpectedMergeOutput(output, m)) {
    return { reason: 'incorrect-merge-result', values: { inversions, counts } };
  }
  return { stats: { inversions, ...counts } };
}

function runSize(m, blockSizes, usePairReference, measure, totalStart, report, failures) {
  const sizeStart = performance.now();
  const plannedBytes = (2 * blockSizes.length + 2) * m * Uint32Array.BYTES_PER_ELEMENT;

  function fail(stage, reason, condition, trial, repetitions, values) {
    failures.push({ m, b: condition?.b, tail: condition?.tail, stage, trial,
      repetitions, reason, values });
  }

  function timeLimitReached(stage, condition, trial, repetitions) {
    const now = performance.now();
    const totalMs = now - totalStart;
    const sizeMs = now - sizeStart;
    if (totalMs < TOTAL_LIMIT_MS && sizeMs < SIZE_LIMIT_MS) return false;
    const reason = totalMs >= TOTAL_LIMIT_MS ? 'total-time-limit' : 'size-time-limit';
    fail(stage, reason, condition, trial, repetitions, { totalMs, sizeMs });
    return true;
  }

  if (timeLimitReached('allocation')) return 'stop';
  if (plannedBytes > 16 * MIB) {
    fail('allocation', 'buffer-limit', undefined, undefined, undefined, { plannedBytes });
    return 'stop';
  }
  let conditions;
  let output;
  try {
    conditions = makeConditions(m, blockSizes);
    output = new Uint32Array(2 * m);
  } catch (error) {
    fail('allocation', 'allocation-failed', undefined, undefined, undefined,
      { plannedBytes, error: String(error) });
    return 'stop';
  }
  report.bufferBytes = output.byteLength;
  for (const { tail, left, right } of conditions) {
    if (tail === 'L') report.bufferBytes += left.byteLength + right.byteLength;
  }
  report.bufferMiB = report.bufferBytes / MIB;

  for (const condition of conditions) {
    if (timeLimitReached('checks', condition)) return 'stop';
    const { reason, values, stats } = checkCondition(condition, output, m, usePairReference);
    if (reason) {
      fail('checks', reason, condition, undefined, undefined, values);
      return 'incorrect';
    }
    report.counts.push({ condition: condition.name, b: condition.b, tail: condition.tail, ...stats });
  }
  report.checksPassed = true;
  if (timeLimitReached('checks')) return 'stop';
  if (usePairReference) return 'next';

  function runBatch(condition, repetitions, stage, trial) {
    const { left, right } = condition;
    function mergeBatch() {
      for (let repetition = 0; repetition < repetitions; repetition++) {
        mergeSorted(left, right, output);
      }
    }
    let elapsedMs;
    function timedBatch() {
      const start = performance.now();
      mergeBatch();
      elapsedMs = performance.now() - start;
    }

    if (timeLimitReached(stage, condition, trial, repetitions)) return { status: 'stop' };
    output.fill(UNWRITTEN);
    if (stage === 'measurement') {
      report.trials[trial - 1].order.push(condition.name);
      // The wrapper records the trial. This inner duration enforces the batch limits.
      measure(condition.name, 'mergeSorted', trial, timedBatch);
    } else if (stage === 'pilot') {
      timedBatch();
    } else {
      mergeBatch();
    }

    if (!isExpectedMergeOutput(output, m)) {
      fail(stage, 'incorrect-batch-output', condition, trial, repetitions, { elapsedMs });
      return { status: 'incorrect' };
    }
    if (timeLimitReached(stage, condition, trial, repetitions)) return { status: 'stop' };
    if (stage === 'pilot' || stage === 'measurement') {
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0 ||
          (stage === 'measurement' && (elapsedMs === 0 || elapsedMs > 500))) {
        fail(stage, 'invalid-batch-time', condition, trial, repetitions, { elapsedMs });
        return { status: 'next' };
      }
    }
    return { elapsedMs };
  }

  for (const condition of conditions) {
    const { status } = runBatch(condition, 16, 'warmup');
    if (status) return status;
  }

  for (let repetitions = 1; repetitions <= 4096; repetitions *= 2) {
    let minMs = Infinity;
    let maxMs = -Infinity;
    const batches = [];
    for (const condition of conditions) {
      const { status, elapsedMs } = runBatch(condition, repetitions, 'pilot');
      if (status) return status;
      batches.push({ b: condition.b, tail: condition.tail, elapsedMs });
      minMs = Math.min(minMs, elapsedMs);
      maxMs = Math.max(maxMs, elapsedMs);
    }
    if (minMs >= 10 && maxMs <= 500) {
      report.repetitions = repetitions;
      break;
    }
    if ((minMs < 10 && maxMs > 500) || repetitions === 4096) {
      fail('pilot', 'no-acceptable-batch-size', undefined, undefined, repetitions,
        { minMs, maxMs, batches });
      return 'next';
    }
  }

  const { repetitions } = report;
  for (const condition of conditions) {
    const { status } = runBatch(condition, repetitions, 'batch-warmup');
    if (status) return status;
  }

  const trialOrders = makeTrialOrders(conditions);
  for (const [index, order] of trialOrders.entries()) {
    const trial = index + 1;
    report.trials.push({ trial, order: [] });
    for (const condition of order) {
      const { status } = runBatch(condition, repetitions, 'measurement', trial);
      if (status) return status;
    }
  }
  report.timingComplete = true;
  return 'next';
}

export function run(measure) {
  const totalStart = performance.now();
  const smallSizes = [2, 4, 8, 16, 32];
  const timingSizes = [1024, 4096, 16384, 65536, 262144];
  const sizes = [];
  const failures = [];

  for (const m of smallSizes.concat(timingSizes)) {
    const usePairReference = m <= 32;
    const blockSizes = usePairReference ? [] : [1, 8, 64, m / 2];
    if (usePairReference) {
      for (let b = 1; b <= m / 2; b++) {
        if ((m / 2) % b === 0) blockSizes.push(b);
      }
    }
    const report = { m, checksPassed: false, counts: [], repetitions: null,
      trials: [], timingComplete: false };
    sizes.push(report);
    const status = runSize(m, blockSizes, usePairReference, measure, totalStart, report, failures);
    if (status === 'incorrect') {
      report.checksPassed = false;
      break;
    }
    if (status === 'stop') break;
  }

  const checksPassed = sizes.length === smallSizes.length + timingSizes.length &&
    sizes.every((size) => size.checksPassed);
  return { checksPassed, seed: SEED, sizes, failures };
}
