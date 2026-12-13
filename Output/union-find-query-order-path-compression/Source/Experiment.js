function findFullCompression(parent, vertex) {
  let root = vertex;
  while (true) {
    const next = parent[root];
    if (next === root) {
      break;
    }
    root = next;
  }

  let current = vertex;
  while (current !== root) {
    const next = parent[current];
    if (next !== root) {
      parent[current] = root;
    }
    current = next;
  }
  return root;
}

function findFullCompressionCounted(parent, vertex, counts) {
  let root = vertex;
  while (true) {
    const next = parent[root];
    counts.reads += 1;
    if (next === root) {
      break;
    }
    root = next;
  }

  let current = vertex;
  while (current !== root) {
    const next = parent[current];
    counts.reads += 1;
    if (next !== root) {
      parent[current] = root;
      counts.writes += 1;
    }
    current = next;
  }
  return root;
}

function findPathHalving(parent, vertex) {
  let current = vertex;
  while (true) {
    const next = parent[current];
    if (next === current) {
      return current;
    }

    const grandparent = parent[next];
    if (grandparent === next) {
      return next;
    }

    parent[current] = grandparent;
    current = grandparent;
  }
}

function findPathHalvingCounted(parent, vertex, counts) {
  let current = vertex;
  while (true) {
    const next = parent[current];
    counts.reads += 1;
    if (next === current) {
      return current;
    }

    const grandparent = parent[next];
    counts.reads += 1;
    if (grandparent === next) {
      return next;
    }

    parent[current] = grandparent;
    counts.writes += 1;
    current = grandparent;
  }
}

function findReference(parent, vertex, maxDepth) {
  if (!Number.isInteger(vertex) || vertex < 0 || vertex >= parent.length) {
    throw new RangeError("Vertex index out of bounds");
  }
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError("Invalid maximum depth");
  }

  let current = vertex;
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    const next = parent[current];
    if (next < 0 || next >= parent.length) {
      throw new RangeError("Parent index out of bounds");
    }
    if (next === current) {
      return { root: current, depth };
    }
    current = next;
  }
  throw new RangeError("Root not found within maximum depth");
}


const experimentOrders = ['巡回', '連続'];
const experimentBlockOrders = [[0, 1, 3, 2], [1, 2, 0, 3], [2, 3, 1, 0], [3, 0, 2, 1]];

function experimentRequire(condition, reason) {
  if (!condition) throw new Error(reason);
}

function experimentInput(n, maxDepth, targetCount, r) {
  const parent = new Int32Array(n);
  const targets = new Int32Array(targetCount);
  for (let vertex = 0; vertex < n; vertex++) parent[vertex] = vertex;
  for (let stride = 1; stride < n; stride *= 2) {
    for (let smaller = 0; smaller < n; smaller += 2 * stride) {
      parent[smaller + stride] = smaller;
    }
  }

  let deepest = 0;
  let selected = 0;
  for (let vertex = 0; vertex < n; vertex++) {
    const { root, depth } = findReference(parent, vertex, maxDepth);
    if (root !== 0) throw new Error(`初期木の根が不一致（頂点 ${vertex}）`);
    deepest = Math.max(deepest, depth);
    if (depth === maxDepth - 4) targets[selected++] = vertex;
  }
  experimentRequire(deepest === maxDepth, '初期木の最大深さが不一致');
  experimentRequire(selected === targetCount, '対象頂点数が不一致');

  const length = targetCount * r;
  experimentRequire(n <= 65536 && length <= 29120, '入力上限を超過');
  const cyclic = new Int32Array(length);
  const grouped = new Int32Array(length);
  for (let pass = 0; pass < r; pass++) cyclic.set(targets, pass * targetCount);
  for (let index = 0; index < targetCount; index++) {
    grouped.fill(targets[index], index * r, (index + 1) * r);
  }

  experimentRequire(cyclic.length === length && grouped.length === length, '問い合わせ列長が不一致');
  // 各位置を照合すれば、出現回数と初出順の両方を確認できる。
  for (let index = 0; index < length; index++) {
    if (cyclic[index] !== targets[index % targetCount] || grouped[index] !== targets[Math.floor(index / r)]) {
      throw new Error(`問い合わせ列の順序または出現回数が不一致（位置 ${index}）`);
    }
  }
  return { parent, targets, queries: [cyclic, grouped] };
}

function experimentSameParents(first, second) {
  for (let vertex = 0; vertex < first.length; vertex++) {
    if (first[vertex] !== second[vertex]) throw new Error(`終了時の親が不一致（頂点 ${vertex}）`);
  }
}

function experimentCheck(input, queries, method, copies, maxDepth) {
  const [countedParent, timedParent] = copies;
  countedParent.set(input.parent);
  timedParent.set(input.parent);
  const { find, counted } = method;
  const counts = { reads: 0, writes: 0 };
  for (const vertex of queries) {
    if (counted(countedParent, vertex, counts) !== 0) {
      throw new Error(`操作回数版の根が不一致（頂点 ${vertex}）`);
    }
    if (find(timedParent, vertex) !== 0) throw new Error(`計時版の根が不一致（頂点 ${vertex}）`);
  }
  experimentSameParents(countedParent, timedParent);

  let target = 0;
  let totalDepth = 0;
  let deepest = 0;
  for (let vertex = 0; vertex < countedParent.length; vertex++) {
    const { root, depth } = findReference(countedParent, vertex, maxDepth);
    if (root !== 0) throw new Error(`終了時の根が不一致（頂点 ${vertex}）`);
    if (vertex === input.targets[target]) {
      totalDepth += depth;
      deepest = Math.max(deepest, depth);
      target++;
    }
  }
  return { ...counts, meanDepth: totalDepth / target, maxDepth: deepest };
}

export function run(measure) {
  const methods = [
    { name: '完全経路圧縮', find: findFullCompression, counted: findFullCompressionCounted },
    { name: '経路半減', find: findPathHalving, counted: findPathHalvingCounted },
  ];
  const result = { checksPassed: false, seed: 0, conditions: [], failures: [], memory: [], checksum: 0 };
  const startedAt = performance.now();

  for (const { n, maxDepth, targetCount, batchSize } of [
    { n: 4096, maxDepth: 12, targetCount: 495, batchSize: 16 },
    { n: 65536, maxDepth: 16, targetCount: 1820, batchSize: 4 },
  ]) {
    for (const r of [1, 2, 4, 8, 16]) {
      const pairStartedAt = performance.now();
      const conditions = methods.flatMap(({ name: algorithm }) =>
        experimentOrders.map((order) => ({
          n, r, algorithm, order, condition: `n=${n}, r=${r}, ${order}`,
          queryCount: targetCount * r, batchSize, validTrials: 0, stopReason: null,
        })),
      );
      result.conditions.push(...conditions);
      let phase = '入力生成・照合';
      let block = null;
      let current = null;
      let overallLimit = false;

      function checkTimeBudget() {
        const now = performance.now();
        overallLimit = now - startedAt >= 180000;
        if (overallLimit) throw new Error('全体の180秒上限に到達');
        if (now - pairStartedAt >= 30000) throw new Error('規模・反復回数ごとの30秒上限に到達');
      }

      function recordFailure(error, affected) {
        const reason = error instanceof Error ? error.message : String(error);
        result.failures.push({
          n, r, algorithm: current?.algorithm ?? null, order: current?.order ?? null,
          phase, block, reason,
        });
        for (const condition of affected) {
          if (condition.validTrials < 24) condition.stopReason ??= reason;
        }
      }

      try {
        checkTimeBudget();
        const input = experimentInput(n, maxDepth, targetCount, r);
        const inputBytes = input.parent.buffer.byteLength + input.targets.buffer.byteLength
          + input.queries[0].buffer.byteLength + input.queries[1].buffer.byteLength;
        const memory = { n, r, inputBytes, checkBytes: inputBytes, timingBytes: inputBytes };
        result.memory.push(memory);

        phase = '配列確保';
        checkTimeBudget();
        experimentRequire(inputBytes + batchSize * input.parent.byteLength <= 2 * 1024 * 1024, '2 MiBのメモリ上限を超過');
        const copies = [];
        for (let index = 0; index < batchSize; index++) {
          copies.push(new Int32Array(n));
          memory.checkBytes += copies[index].buffer.byteLength;
        }

        for (const [methodIndex, method] of methods.entries()) {
          const pair = conditions.slice(methodIndex * 2, methodIndex * 2 + 2);
          for (const [orderIndex, condition] of pair.entries()) {
            current = condition;
            phase = '正解確認';
            checkTimeBudget();
            try {
              condition.metrics = experimentCheck(input, input.queries[orderIndex], method, copies, maxDepth);
              if (r === 1 && !condition.stopReason) {
                phase = '対照条件の確認';
                if (orderIndex === 0) {
                  copies[2].set(copies[0]);
                } else {
                  experimentSameParents(copies[2], copies[0]);
                  for (const key of ['reads', 'writes', 'meanDepth', 'maxDepth']) {
                    experimentRequire(pair[0].metrics[key] === condition.metrics[key], `対照条件の ${key} が不一致`);
                  }
                }
              }
            } catch (error) {
              recordFailure(error, pair);
            }
          }
        }

        if (conditions.some((condition) => !condition.stopReason)) memory.timingBytes = memory.checkBytes;
        for (block = 1; block <= 28; block++) {
          phase = block <= 4 ? 'ウォームアップ' : '計時';
          for (const index of experimentBlockOrders[(block - 1) % 4]) {
            current = conditions[index];
            if (current.stopReason) continue;
            checkTimeBudget();
            const methodIndex = Math.floor(index / 2);
            const { find } = methods[methodIndex];
            const queries = input.queries[index % 2];
            for (const parent of copies) parent.set(input.parent);
            checkTimeBudget();

            let checksum;
            const batch = () => {
              let sum = 0;
              for (const parent of copies) {
                for (const vertex of queries) sum += find(parent, vertex);
              }
              checksum = sum;
              return sum;
            };
            try {
              if (block <= 4) batch();
              else measure(current.condition, current.algorithm, block - 4, batch);
              experimentRequire(checksum === 0, 'バッチのチェックサムが不一致');
              result.checksum += checksum;
              if (block > 4) current.validTrials++;
            } catch (error) {
              recordFailure(error, conditions.slice(methodIndex * 2, methodIndex * 2 + 2));
            }
            checkTimeBudget();
          }
        }
      } catch (error) {
        recordFailure(error, conditions);
        if (overallLimit) return result;
      }
    }
  }

  result.checksPassed = result.failures.length === 0 && result.conditions.every(({ validTrials }) => validTrials === 24);
  return result;
}
