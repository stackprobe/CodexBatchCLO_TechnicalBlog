function buildWholeTrie(input) {
  return buildIntervalTrie(input, Math.max(1, input.length));
}

function buildIntervalTrie(input, width) {
  if (!Number.isSafeInteger(width) || width < 1) {
    throw new RangeError("width must be a positive safe integer");
  }

  const result = {
    createdNodes: 0,
    peakLiveNodes: 0,
    mapGetCalls: 0,
    root: null,
  };
  let root = null;

  for (let start = 0; start < input.length; start += width) {
    root = null;
    root = { terminal: false, children: new Map() };
    const end = Math.min(start + width, input.length);
    let liveNodes = 0;

    for (let index = start; index < end; index++) {
      liveNodes += registerTrieString(root, input[index], result);
    }

    // Nodes only accumulate within this interval.
    result.peakLiveNodes = Math.max(result.peakLiveNodes, liveNodes);
  }

  result.root = root;
  return result;
}

function registerTrieString(root, value, counters) {
  let node = root;
  let createdNodes = 0;

  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    let child = node.children.get(character);
    counters.mapGetCalls++;

    if (child === undefined) {
      child = { terminal: false, children: new Map() };
      node.children.set(character, child);
      createdNodes++;
    }

    node = child;
  }

  node.terminal = true;
  counters.createdNodes += createdNodes;
  return createdNodes;
}

function countTriePrefixes(input, width) {
  if (!Number.isSafeInteger(width) || width < 1) {
    throw new RangeError("width must be a positive safe integer");
  }

  const prefixIntervalCounts = new Map();
  let createdNodes = 0;
  let peakLiveNodes = 0;
  let mapGetCalls = 0;

  for (let start = 0; start < input.length; start += width) {
    const intervalPrefixes = new Set();
    const end = Math.min(start + width, input.length);

    for (let index = start; index < end; index++) {
      const value = input[index];
      mapGetCalls += value.length;
      for (let length = 1; length <= value.length; length++) {
        intervalPrefixes.add(value.slice(0, length));
      }
    }

    createdNodes += intervalPrefixes.size;
    peakLiveNodes = Math.max(peakLiveNodes, intervalPrefixes.size);

    for (const prefix of intervalPrefixes) {
      const count = prefixIntervalCounts.get(prefix) ?? 0;
      prefixIntervalCounts.set(prefix, count + 1);
    }
  }

  let creationDifference = 0;
  for (const count of prefixIntervalCounts.values()) {
    creationDifference += count - 1;
  }

  return {
    whole: {
      createdNodes: prefixIntervalCounts.size,
      peakLiveNodes: prefixIntervalCounts.size,
      mapGetCalls,
    },
    interval: { createdNodes, peakLiveNodes, mapGetCalls },
    creationDifference,
    prefixIntervalCounts,
  };
}


const TRIE_SEEDS = [104729, 130363, 155921];
const TRIE_ORDER_SEED = 424242;
const TRIE_VALUE_COUNT = 2048;
const TRIE_VALUE_LENGTH = 12;
const TRIE_MAX_PREFIXES = TRIE_VALUE_COUNT * TRIE_VALUE_LENGTH;
const TRIE_COUNTER_KEYS = ["createdNodes", "peakLiveNodes", "mapGetCalls"];
const WHOLE_TRIE = "buildWholeTrie";
const INTERVAL_TRIE = "buildIntervalTrie";

class TrieExperimentFailure extends Error {
  constructor(kind, observed, expected) {
    super(kind);
    this.observed = observed;
    this.expected = expected;
  }
}

function checkTrieExperiment(condition, kind, observed, expected) {
  if (!condition) {
    throw new TrieExperimentFailure(kind, observed, expected);
  }
}

function trieRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state ^ (state << 13)) >>> 0;
    state = (state ^ (state >>> 17)) >>> 0;
    state = (state ^ (state << 5)) >>> 0;
    return state;
  };
}

function trieValues(seed) {
  const next = trieRandom(seed);
  const alphabet = "0123456789abcdef";
  function part() {
    let value = "";
    for (let i = 0; i < 6; i++) {
      value += alphabet[next() & 15];
    }
    return value;
  }

  const suffixes = new Set();
  while (suffixes.size < TRIE_VALUE_COUNT) {
    suffixes.add(part());
  }
  return {
    variable: Array.from(suffixes, suffix => part() + suffix),
    common: Array.from(suffixes, suffix => "000000" + suffix),
  };
}

function trieInput(values, repetitions, placement) {
  const input = new Array(values.length * repetitions);
  for (let index = 0; index < input.length; index++) {
    const valueIndex = placement === "scattered"
      ? index % values.length
      : Math.floor(index / repetitions);
    input[index] = values[valueIndex];
  }
  return input;
}

function checkTrieInput(input, values, repetitions) {
  const size = TRIE_VALUE_COUNT * repetitions;
  checkTrieExperiment(input.length === size && size <= 32768,
    "input-length", input.length, size);

  // Both placements must match the same multiset of generated values.
  const counts = new Map(values.map(value => [value, 0]));
  checkTrieExperiment(counts.size === TRIE_VALUE_COUNT,
    "distinct-values", counts.size, TRIE_VALUE_COUNT);
  for (const value of input) {
    checkTrieExperiment(typeof value === "string" && value.length === TRIE_VALUE_LENGTH && /^[0-9a-f]+$/.test(value),
      "input-value", { type: typeof value, length: value?.length }, `${TRIE_VALUE_LENGTH} hexadecimal characters`);
    const count = counts.get(value);
    checkTrieExperiment(count !== undefined, "unexpected-value", false, true);
    counts.set(value, count + 1);
  }
  for (const count of counts.values()) {
    checkTrieExperiment(count === repetitions, "value-frequency", count, repetitions);
  }
}

function trieCounters(result) {
  const { createdNodes, peakLiveNodes, mapGetCalls } = result;
  return { createdNodes, peakLiveNodes, mapGetCalls };
}

function checkTrieCounters(observed, expected, kind = "counters") {
  checkTrieExperiment(TRIE_COUNTER_KEYS.every(key => observed[key] === expected[key]),
    kind, observed, expected);
}

function trieExpected(input, width, characterCount) {
  const reference = countTriePrefixes(input, width);
  const prefixes = reference.prefixIntervalCounts;
  checkTrieExperiment(prefixes.size <= TRIE_MAX_PREFIXES,
    "prefix-limit", prefixes.size, TRIE_MAX_PREFIXES);

  let difference = 0;
  for (const intervalCount of prefixes.values()) {
    difference += intervalCount - 1;
  }
  checkTrieExperiment(reference.creationDifference === difference,
    "prefix-interval-difference", reference.creationDifference, difference);
  checkTrieExperiment(reference.interval.createdNodes - reference.whole.createdNodes === difference,
    "creation-difference", reference.interval.createdNodes - reference.whole.createdNodes, difference);
  checkTrieCounters(trieCounters(reference.whole), {
    createdNodes: prefixes.size,
    peakLiveNodes: prefixes.size,
    mapGetCalls: characterCount,
  }, "whole-reference");
  checkTrieExperiment(reference.interval.mapGetCalls === characterCount,
    "interval-map-get-calls", reference.interval.mapGetCalls, characterCount);
  checkTrieExperiment(reference.interval.peakLiveNodes <= TRIE_MAX_PREFIXES,
    "prefix-limit", reference.interval.peakLiveNodes, TRIE_MAX_PREFIXES);

  const whole = trieCounters(reference.whole);
  const interval = trieCounters(reference.interval);
  if (width === input.length) {
    checkTrieCounters(interval, whole, "full-width");
  }
  return { whole, interval };
}

function checkTrieTerminals(root, input, start) {
  for (let index = start; index < input.length; index++) {
    let node = root;
    for (const character of input[index]) {
      node = node?.children.get(character);
    }
    checkTrieExperiment(node?.terminal === true, "terminal", node?.terminal, true);
  }
}

function checkSmallTries(context) {
  const input = ["ab", "ab", "ac", "xy", "ab"];
  const whole = { createdNodes: 5, peakLiveNodes: 5, mapGetCalls: 10 };
  const intervalCases = [
    { width: 1, createdNodes: 10, peakLiveNodes: 2 },
    { width: 3, createdNodes: 7, peakLiveNodes: 4 },
    { width: input.length, createdNodes: 5, peakLiveNodes: 5 },
  ];
  for (const { width, createdNodes, peakLiveNodes } of intervalCases) {
    context.width = width;
    context.algorithm = "countTriePrefixes";
    const interval = { createdNodes, peakLiveNodes, mapGetCalls: 10 };
    const reference = trieExpected(input, width, 10);
    checkTrieCounters(reference.whole, whole);
    checkTrieCounters(reference.interval, interval);

    context.algorithm = WHOLE_TRIE;
    const wholeResult = buildWholeTrie(input);
    try {
      checkTrieCounters(trieCounters(wholeResult), whole);
      checkTrieTerminals(wholeResult.root, input, 0);
    } finally {
      wholeResult.root = null;
    }

    context.algorithm = INTERVAL_TRIE;
    const intervalResult = buildIntervalTrie(input, width);
    try {
      checkTrieCounters(trieCounters(intervalResult), interval);
      const lastStart = Math.floor((input.length - 1) / width) * width;
      checkTrieTerminals(intervalResult.root, input, lastStart);
    } finally {
      intervalResult.root = null;
    }
  }
}

function trieComparisonPlan() {
  const comparisons = [];
  const next = trieRandom(TRIE_ORDER_SEED);
  for (const seed of TRIE_SEEDS) {
    for (const prefix of ["variable", "common"]) {
      for (const repetitions of [1, 2, 4, 8, 16]) {
        const size = TRIE_VALUE_COUNT * repetitions;
        const widths = [64, 256, 1024, 4096].filter(width => width < size);
        widths.push(size);
        const placements = repetitions === 1 ? ["shared"] : ["consecutive", "scattered"];
        for (const placement of placements) {
          for (const width of widths) {
            const order = [];
            for (let group = 0; group < 4; group++) {
              const wholeFirst = (next() & 1) === 0;
              order.push(wholeFirst ? WHOLE_TRIE : INTERVAL_TRIE,
                wholeFirst ? INTERVAL_TRIE : WHOLE_TRIE);
            }
            comparisons.push({
              condition: `seed=${seed},prefix=${prefix},r=${repetitions},placement=${placement},width=${width}`,
              seed, prefix, repetitions, placement, width, size,
              duplicateRate: (size - TRIE_VALUE_COUNT) / size,
              order, status: "pending", completedPairs: 0,
            });
          }
        }
      }
    }
  }
  return comparisons;
}

function runTriePair(measure, comparison, context, input, expected, first, trial, measured) {
  const second = first === WHOLE_TRIE ? INTERVAL_TRIE : WHOLE_TRIE;
  context.trial = trial;
  context.first = first;
  for (const algorithm of [first, second]) {
    context.algorithm = algorithm;
    context.stage = measured ? "measurement" : "warmup";
    const isWhole = algorithm === WHOLE_TRIE;
    const build = isWhole ? () => buildWholeTrie(input) : () => buildIntervalTrie(input, comparison.width);
    let result;
    try {
      if (measured) {
        measure(comparison.condition, algorithm, trial, () => { result = build(); });
      } else {
        result = build();
      }
      context.stage = measured ? "measurement-check" : "warmup-check";
      checkTrieExperiment(result != null, "missing-result", false, true);
      const observed = trieCounters(result);
      checkTrieExperiment(observed.peakLiveNodes <= TRIE_MAX_PREFIXES,
        "node-limit", observed.peakLiveNodes, TRIE_MAX_PREFIXES);
      checkTrieCounters(observed, isWhole ? expected.whole : expected.interval);
    } finally {
      if (result != null) {
        result.root = null;
      }
    }
  }
}

function triePrefixFrequencies(values, repetitions, placement, width) {
  const counts = countTriePrefixes(trieInput(values, repetitions, placement), width).prefixIntervalCounts;
  // Sorting aligns the same prefix across placements without retaining both maps.
  const prefixes = Array.from(counts.keys()).sort();
  const frequencies = new Uint16Array(prefixes.length);
  const lengths = new Uint8Array(prefixes.length);
  for (let index = 0; index < prefixes.length; index++) {
    frequencies[index] = counts.get(prefixes[index]);
    lengths[index] = prefixes[index].length;
  }
  return { frequencies, lengths };
}

function triePlacementContributions(values, repetitions, width, size) {
  const byLength = Array.from({ length: TRIE_VALUE_LENGTH }, (_, index) => ({
    prefixLength: index + 1, increase: 0, decrease: 0,
  }));
  if (width < size) {
    const consecutive = triePrefixFrequencies(values, repetitions, "consecutive", width);
    const scattered = triePrefixFrequencies(values, repetitions, "scattered", width);
    for (let index = 0; index < scattered.frequencies.length; index++) {
      const delta = scattered.frequencies[index] - consecutive.frequencies[index];
      const contribution = byLength[scattered.lengths[index] - 1];
      contribution.increase += Math.max(0, delta);
      contribution.decrease += Math.min(0, delta);
    }
  }
  return byLength;
}

function trieFailureRecord(context, error) {
  return {
    ...context,
    kind: error instanceof TrieExperimentFailure ? error.message : "exception",
    observed: error instanceof TrieExperimentFailure ? error.observed : String(error),
    expected: error instanceof TrieExperimentFailure ? error.expected : null,
  };
}

export function run(measure) {
  const comparisons = trieComparisonPlan();
  const failures = [];
  const report = { checksPassed: false, seed: TRIE_SEEDS[0], orderSeed: TRIE_ORDER_SEED, comparisons, failures };
  const smallContext = { stage: "small-input-check", condition: "small-input" };
  try {
    checkSmallTries(smallContext);
  } catch (error) {
    failures.push(trieFailureRecord(smallContext, error));
    return report;
  }

  let currentSeed;
  let valuesByPrefix;
  const consecutiveByWidth = new Map();
  for (const comparison of comparisons) {
    const { seed, prefix, repetitions, placement, width, size } = comparison;
    const context = { condition: comparison.condition, seed, stage: "input" };
    try {
      if (seed !== currentSeed) {
        valuesByPrefix = trieValues(seed);
        currentSeed = seed;
      }
      const values = valuesByPrefix[prefix];
      let input = trieInput(values, repetitions, placement);
      checkTrieInput(input, values, repetitions);

      context.stage = "reference";
      const expected = trieExpected(input, width, size * TRIE_VALUE_LENGTH);
      const placementKey = `${seed}/${prefix}/${repetitions}/${width}`;
      const consecutive = consecutiveByWidth.get(placementKey);
      if (placement === "scattered" && consecutive) {
        checkTrieCounters(expected.whole, consecutive.whole, "placement-whole");
      }

      for (let trial = 1; trial <= 4; trial++) {
        const first = trial % 2 === 1 ? WHOLE_TRIE : INTERVAL_TRIE;
        runTriePair(measure, comparison, context, input, expected, first, trial, false);
      }
      for (let index = 0; index < comparison.order.length; index++) {
        const trial = index + 1;
        runTriePair(measure, comparison, context, input, expected, comparison.order[index], trial, true);
        comparison.completedPairs = trial;
      }
      input = null;

      context.stage = "counter-summary";
      delete context.algorithm;
      delete context.trial;
      delete context.first;
      comparison.counters = expected;
      comparison.creationDifference = expected.interval.createdNodes - expected.whole.createdNodes;
      comparison.createdNodesPerInput = {
        whole: expected.whole.createdNodes / size,
        interval: expected.interval.createdNodes / size,
      };
      if (placement === "consecutive") {
        consecutiveByWidth.set(placementKey, expected);
      }
      if (placement === "scattered" && consecutive) {
        const delta = expected.interval.createdNodes - consecutive.interval.createdNodes;
        comparison.scatteredMinusConsecutive = delta;
        if (delta <= 0) {
          comparison.placementContributions = triePlacementContributions(values, repetitions, width, size);
          const sum = comparison.placementContributions.reduce(
            (total, item) => total + item.increase + item.decrease, 0);
          checkTrieExperiment(sum === delta, "placement-contributions", sum, delta);
        }
        consecutiveByWidth.delete(placementKey);
      }
      comparison.status = "complete";
    } catch (error) {
      const failure = trieFailureRecord(context, error);
      failures.push(failure);
      comparison.status = "failed";
      if (failure.kind !== "exception" && failure.kind !== "prefix-limit" && failure.kind !== "node-limit") {
        return report;
      }
    }
  }
  report.checksPassed = failures.length === 0;
  return report;
}
