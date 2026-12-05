// Extension-only integration with Marinara 2.5's generation SSE and chat APIs.
function createMarinaraAutomaticTranslation({
  marinara,
  fetch,
  headersFor,
  scopeFor,
  translate,
  gameSource,
  createSplitPreparation,
  onSplitPreview,
  onPartialRows,
  onTranslationDisplayChange,
}) {
  const leases = new Map();
  const attempts = new Map();
  const pendingTranslations = new Map();
  const gates = new Map();
  const messageOwners = new Map();
  const splitRuns = new Map();
  const retryRuns = new Map();
  // Reuse native chat reads for manual routing. Bounded, session-only metadata.
  const routingMetadata = new Map();
  const notifyPartial = (chatId, rows, kind = 'observed') => {
    try { onPartialRows?.(chatId, rows, kind); } catch { /* UI is optional. */ }
  };
  const cancelRetry = chatId => {
    const run = retryRuns.get(chatId);
    if (run) run.controller.abort();
  };
  let abort = new AbortController();
  let stopped = false;
  let initialized = false;
  let recovery = {};
  let journalQueue = Promise.resolve();
  let markReady;
  const ready = new Promise((resolve) => {
    markReady = resolve;
  });
  const parse = (value) => {
    if (value && typeof value === "object") return value;
    try {
      return JSON.parse(value || "{}");
    } catch {
      return {};
    }
  };
  const rememberChat = chat => {
    if (typeof chat?.id !== "string" || chat.metadata === undefined) return;
    const meta = parse(chat.metadata);
    const keys = ["translationProvider", "translationConnectionId", "translationTargetLang", "translationInputTargetLang",
      "translationOutputTargetLang", "translationPrompt", "translationInputPrompt", "translationOutputPrompt",
      "mallangTranslationModelSwitchEnabled", "mallangTranslationModelSwitchRules", "translationDisplayOnly"];
    const snapshot = { ...Object.fromEntries(keys.map(key => [key, meta[key]])), game: chat.mode === "game" || meta.chatMode === "game" };
    const previous = routingMetadata.get(chat.id);
    routingMetadata.delete(chat.id);
    routingMetadata.set(chat.id, previous && JSON.stringify(previous) === JSON.stringify(snapshot) ? previous : snapshot);
    if (routingMetadata.size > 16) routingMetadata.delete(routingMetadata.keys().next().value);
    if (!previous || (previous.translationDisplayOnly === true) !== (snapshot.translationDisplayOnly === true)) {
      try { onTranslationDisplayChange?.(chat.id); } catch { /* UI is optional. */ }
    }
  };
  const modelPlan = (meta, provider, connectionId) =>
    typeof marinara.estimateTextTokens === "function" && typeof MARINARA_SPLIT_WORKER !== "undefined"
      ? MARINARA_SPLIT_WORKER.modelSwitchPlan(meta, { provider, connectionId }) : undefined;
  const chatUrl = (chatId) => `/api/chats/${encodeURIComponent(chatId)}`;
  const restorationKey = `marinara-translation-tools-restored:${marinara.extension.id}`;
  let confirmed = {};
  try {
    const value = parse(localStorage.getItem(restorationKey));
    if (value && typeof value === "object" && !Array.isArray(value)) confirmed = value;
  } catch {
    /* Storage may be unavailable. */
  }
  const confirmation = (chatId, value) => {
    if (value === undefined) delete confirmed[chatId];
    else confirmed[chatId] = value;
    try {
      localStorage.setItem(restorationKey, JSON.stringify(confirmed));
    } catch {
      /* Server journal remains available. */
    }
  };
  const request = async (url, headers, method = "GET", body, keepalive = false) => {
    const response = await fetch(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      keepalive,
    });
    if (!response.ok) throw new Error(`자동 번역: ${method} ${url} (${response.status})`);
    return response;
  };
  const json = async (...args) => (await request(...args)).json();
  const remember = () => {
    const snapshot = { ...recovery };
    const write = journalQueue
      .catch(() => {})
      .then(() => marinara.storage.patch({ automaticTranslationRecovery: snapshot }));
    journalQueue = write;
    return write;
  };
  const gate = (id, work) => {
    const operation = (gates.get(id) || Promise.resolve()).catch(() => {}).then(work);
    gates.set(id, operation);
    return operation.finally(() => {
      if (gates.get(id) === operation) gates.delete(id);
    });
  };
  const metadataHeaders = (input, init) => {
    const headers = headersFor(input, init);
    headers.set("Content-Type", "application/json");
    headers.set("X-Marinara-CSRF", "1");
    return headers;
  };
  const release = (lease) =>
    gate(lease.chatId, async () => {
      lease.count--;
      if (lease.count > 0 || leases.get(lease.chatId) !== lease) return;
      try {
        await request(
          `${chatUrl(lease.chatId)}/metadata`,
          lease.headers,
          "PATCH",
          { autoTranslate: lease.enabled },
          true,
        );
        confirmation(lease.chatId, lease.enabled);
        leases.delete(lease.chatId);
        delete recovery[lease.chatId];
        await remember();
        confirmation(lease.chatId);
      } catch (error) {
        marinara.log.warn("자동 번역 설정을 복원하지 못했습니다. 다음 실행 시 재시도합니다.", error);
      }
    });
  const acquire = (chatId, headers) =>
    gate(chatId, async () => {
      const existing = leases.get(chatId);
      if (existing) {
        existing.count++;
        return existing;
      }
      const chat = await json(chatUrl(chatId), headers);
      rememberChat(chat);
      if (parse(chat.metadata).autoTranslate !== true) return null;
      const lease = { chatId, headers, enabled: true, count: 1, chat };
      confirmation(chatId);
      recovery[chatId] = true;
      await remember(); // Journal before changing the server, for reload/crash recovery.
      try {
        await request(`${chatUrl(chatId)}/metadata`, headers, "PATCH", { autoTranslate: false });
        leases.set(chatId, lease);
        return lease;
      } catch (error) {
        // A failed response can still have committed the metadata change. Keep
        // recovery information unless restoring the original state is confirmed.
        try {
          await request(`${chatUrl(chatId)}/metadata`, headers, "PATCH", { autoTranslate: true }, true);
          confirmation(chatId, true);
          delete recovery[chatId];
          await remember();
          confirmation(chatId);
        } catch (restoreError) {
          lease.count = 0;
          leases.set(chatId, lease);
          marinara.log.warn("자동 번역 차단 실패 후 설정 복원을 재시도해야 합니다.", restoreError);
        }
        throw error; // Do not start generation if duplicate-call prevention failed.
      }
    });
  const visibleChat = (chat) => {
    const lease = chat && leases.get(chat.id);
    if (!lease || !Object.prototype.hasOwnProperty.call(chat, "metadata")) return chat;
    const metadata = { ...parse(chat.metadata), autoTranslate: lease.enabled };
    return { ...chat, metadata: typeof chat.metadata === "string" ? JSON.stringify(metadata) : metadata };
  };
  const replaceJson = (response, value) => {
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    headers.delete("Content-Encoding");
    return new Response(JSON.stringify(value), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
  const messageRows = async (chatId, headers) => {
    const payload = await json(`${chatUrl(chatId)}/messages`, headers);
    return Array.isArray(payload) ? payload : payload.messages || [];
  };
  const readSwipe = async (chatId, message, headers) => {
    const swipes = await json(
      `${chatUrl(chatId)}/messages/${encodeURIComponent(message.id)}/swipes`,
      headers,
    );
    const list = Array.isArray(swipes) ? swipes : swipes.swipes || [];
    const index = message.activeSwipeIndex ?? 0;
    const swipe = list.find((item) => item.index === index);
    return swipe ? { ...message, content: swipe.content, extra: swipe.extra, activeSwipeIndex: index, _translationSwipeId: swipe.id } : null;
  };
  // A split run belongs to exactly one ordinary RP reply. Unsupported or
  // ambiguous events fall back to the existing final-source translation.
  const setupSplit = async (run) => {
    if (!createSplitPreparation || typeof marinara.estimateTextTokens !== "function" || typeof MARINARA_SPLIT_TRANSLATION === "undefined" ||
        typeof MARINARA_SPLIT_WORKER === "undefined" || typeof MARINARA_SPLIT_THINKING === "undefined") return;
    const { lease, input } = run;
    const meta = parse(lease.chat.metadata);
    const cfg = MARINARA_SPLIT_TRANSLATION.splitTranslationConfig(meta);
    const ids = Array.isArray(lease.chat.characterIds) ? lease.chat.characterIds : parse(lease.chat.characterIds);
    if (!cfg.enabled || !lease.enabled || lease.chat.mode !== "roleplay" || meta.chatMode === "game" ||
        !Array.isArray(ids) || !ids.length || (ids.length > 1 && meta.groupChatMode === "individual") ||
        input.streaming === false || input.turnGameBots || input.impersonate ||
        meta.translationProvider !== "ai" || !meta.translationConnectionId) return;
    splitRuns.set(lease.chatId, run);
    try {
      const chatParams = parse(meta.chatParameters);
      let tags = chatParams.customThinkingTags;
      if (!Object.prototype.hasOwnProperty.call(chatParams, "customThinkingTags")) {
        const id = input.connectionId || lease.chat.connectionId;
        // Do not speculate if the generation connection's custom reasoning
        // delimiters cannot be determined. No extra lookup for disabled runs.
        if (!id) return;
        const connection = await json("/api/connections/" + encodeURIComponent(id), lease.headers);
        tags = parse(connection.defaultParameters).customThinkingTags;
      }
      let continuation;
      const targetId = input.continueMessageId || input.regenerateMessageId;
      const scope = scopeFor(lease.chatId);
      const needsContext = scope.contextEnabled && (scope.contextIncludeOriginal || scope.contextIncludeTranslation);
      const rows = targetId || needsContext ? await messageRows(lease.chatId, lease.headers) : [];
      run.splitHistory = rows.filter(row => (row.role === "user" || row.role === "assistant") && typeof row.content === "string");
      if (targetId) {
        const target = rows.find(m => m.id === targetId && m.role === "assistant");
        if (!target) return;
        const old = await readSwipe(lease.chatId, target, lease.headers);
        if (!old || typeof old.content !== "string" || typeof old._translationSwipeId !== "string" || !old._translationSwipeId) return;
        run.splitExpected = old;
        const historyIndex = run.splitHistory.findIndex(row => row.id === targetId);
        if (historyIndex < 0) return;
        run.splitHistory = run.splitHistory.slice(0, historyIndex);
        const extra = parse(old.extra);
        if (input.continueMessageId) continuation = {
          source: old.content,
          translation: extra.translationHidden !== true && extra.translationSource === old.content &&
            typeof extra.translation === "string" && extra.translation.trim() ? extra.translation : undefined,
          addNewline: input.continueAddsNewline !== false,
        };
      }
      if (stopped || !lease.enabled || run.splitSuperseded || splitRuns.get(lease.chatId) !== run) return;
      const routing = modelPlan(meta, "ai", meta.translationConnectionId);
      if (continuation) continuation.connectionId = await MARINARA_SPLIT_WORKER.inheritedTranslationConnection(run.splitExpected, parse(run.splitExpected.extra), routing);
      if (stopped || !lease.enabled || run.splitSuperseded || splitRuns.get(lease.chatId) !== run) return;
      run.splitRouting = routing;
      const prepare = createSplitPreparation(run);
      let preparation;
      run.splitPrepare = () => preparation ??= Promise.resolve().then(prepare);
      run.split = MARINARA_SPLIT_WORKER.createSplitTranslation(cfg, run.splitPrepare, continuation, routing,
        () => onSplitPreview?.(run));
      run.splitFilter = MARINARA_SPLIT_THINKING.createInlineThinkingStreamFilter(tags);
      run.afterProcessing = true; // canonical source is mandatory for split-enabled RP.
    } catch (error) {
      marinara.log.warn("분할 번역 초기화 실패: 기존 자동 번역을 사용합니다.", error);
    } finally {
      if (!run.split && splitRuns.get(lease.chatId) === run) splitRuns.delete(lease.chatId);
    }
  };
  const discardSplit = (run) => {
    const hadSplit = !!run.split;
    run.split?.cancel();
    if (run.splitSuperseded) run.abort?.abort();
    run.split = undefined;
    run.splitCandidate = undefined;
    if (hadSplit) onSplitPreview?.(run);
  };
  const eligibleSplitMessage = (run, candidate) => {
    const expected = run.splitExpected;
    if (!expected) return !run.input.regenerateMessageId && !run.input.continueMessageId;
    return candidate.id === expected.id && (run.input.continueMessageId
      ? (candidate.activeSwipeIndex ?? 0) === (expected.activeSwipeIndex ?? 0)
      : (candidate.activeSwipeIndex ?? 0) !== (expected.activeSwipeIndex ?? 0));
  };
  const translateMessage = async (run, candidate, final) => {
    if (stopped || run.cancelled || run.splitSuperseded || !run.lease.enabled || run.input.impersonate) return null;
    const ownerKey = `${run.lease.chatId}:${candidate.id}`;
    if (messageOwners.get(ownerKey) !== run) return null;
    let message = candidate;
    if (final || parse(message.extra).postProcessingPending) {
      const rows = await messageRows(run.lease.chatId, run.lease.headers);
      const current = rows.find((item) => item.id === candidate.id);
      if (!current || (current.activeSwipeIndex ?? 0) !== (candidate.activeSwipeIndex ?? 0)) return null;
      message = await readSwipe(run.lease.chatId, current, run.lease.headers);
    }
    if (
      !message ||
      message.role !== "assistant" ||
      typeof message.content !== "string" ||
      !message.content.trim()
    )
      return null;
    const extra = parse(message.extra);
    if (extra.translationHidden === true || extra.hiddenFromUser === true || extra.commandOnly === true)
      return null;
    const metadata = parse(run.lease.chat.metadata);
    const source =
      run.lease.chat.mode === "game" || metadata.chatMode === "game" ? gameSource(message) : message.content;
    if (!source.trim()) return null;
    const key = `${run.lease.chatId}:${message.id}:${message.activeSwipeIndex ?? 0}`;
    const completed = attempts.get(key);
    if (completed?.sources.has(source)) return completed.promise;
    if (
      extra.translationSource === source &&
      typeof extra.translation === "string" &&
      extra.translation.trim()
    )
      return null;
    const state = completed || { sources: new Set() };
    if (extra.automaticTranslationSource === message.content) return null;
    const pendingKey = `${run.lease.chatId}\n${source}`;
    const pendingEntry = {};
    const split = run.splitCandidate === key ? run.split : undefined;
    if (split) {
      if (typeof message._translationSwipeId !== 'string' || !message._translationSwipeId || extra.postProcessingPending || (run.input.continueMessageId && run.splitExpected?._translationSwipeId !== message._translationSwipeId)) return null;
      pendingEntry.split = true;
    }

    state.sources.add(source);
    attempts.set(key, state);
    const work = async () => {
      if (stopped || run.cancelled || run.splitSuperseded || !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
      const chat = await json(chatUrl(run.lease.chatId), run.lease.headers);
      rememberChat(chat);
      if (stopped || run.cancelled || run.splitSuperseded || !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
      const config = parse(split ? run.lease.chat.metadata : chat.metadata);
      if (split) {
        const currentConfig = parse(chat.metadata);
        const target = value => value.translationOutputTargetLang?.trim() || value.translationTargetLang?.trim() || "en";
        if (currentConfig.translationProvider !== "ai" || target(currentConfig) !== target(config)) return null;
      }
      const provider = config.translationProvider || "google";
      pendingEntry.provider = provider;
      pendingEntry.targetLanguage =
        config.translationOutputTargetLang?.trim() || config.translationTargetLang?.trim() || "en";
      await request(
        `${chatUrl(run.lease.chatId)}/messages/${encodeURIComponent(message.id)}/extra?swipeIndex=${message.activeSwipeIndex ?? 0}`,
        run.lease.headers,
        "PATCH",
        { automaticTranslationSource: message.content },
      );
      if (stopped || run.cancelled || !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
      const splitResult = split ? await split.finish(source) : null;
      if (stopped || run.cancelled || run.splitSuperseded || split?.cancelled() ||
          !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
      let result;
      const wholePlan = split ? undefined : modelPlan(config, provider, config.translationConnectionId);
      let selectedConnection = splitResult?.lastConnectionId;
      if (splitResult) result = { translatedText: splitResult.translation };
      else if (split) {
        const session = await run.splitPrepare();
        if (!session) throw new Error("분할 번역 참고 정보를 준비하지 못했습니다.");
        if (stopped || run.cancelled || run.splitSuperseded || split.cancelled() || !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
        selectedConnection = MARINARA_SPLIT_WORKER.selectTranslationConnection(run.splitRouting, source);
        result = { translatedText: await session.translate(source, run.abort.signal, selectedConnection) };
      } else {
        if (wholePlan) selectedConnection = MARINARA_SPLIT_WORKER.selectTranslationConnection(wholePlan, source);
        result = await translate(
        {
          chatId: run.lease.chatId,
          text: source,
          provider,
          targetLanguage:
            config.translationOutputTargetLang?.trim() || config.translationTargetLang?.trim() || "en",
          connectionId: selectedConnection || config.translationConnectionId,
          systemPrompt:
            config.translationOutputPrompt === undefined
              ? config.translationPrompt
              : config.translationOutputPrompt,
          deeplApiKey: config.deeplApiKey,
          deeplxUrl: config.deeplxUrl,
        },
        run.lease.headers,
        run.abort?.signal || abort.signal,
        message.id,
      );
      }
      if (stopped || run.cancelled || !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
      if (!splitResult && (typeof result.translatedText !== "string" || !result.translatedText.trim()))
        throw new Error("자동 번역 결과가 비어 있습니다.");
      const rows = await messageRows(run.lease.chatId, run.lease.headers);
      const current = rows.find((item) => item.id === message.id);
      if (!current || (current.activeSwipeIndex ?? 0) !== (message.activeSwipeIndex ?? 0)) return null;
      // A new continue/edit must not receive an obsolete result. OFF intentionally
      // retains the pre-rewrite source; the Engine can identify it as such.
      if (final && current.content !== message.content) return null;
      if (stopped || run.cancelled || run.splitSuperseded || split?.cancelled() ||
          !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
      const statePatch = (split || wholePlan) && result.translatedText !== undefined
        ? await MARINARA_SPLIT_WORKER.translationModelStatePatch(message, extra, selectedConnection) : {};
      if (split) {
        const latest = await readSwipe(run.lease.chatId, current, run.lease.headers);
        const latestExtra = parse(latest?.extra);
        if (!latest || latest.content !== source || latest._translationSwipeId !== message._translationSwipeId || latestExtra.translationHidden === true || latestExtra.hiddenFromUser === true ||
            latestExtra.commandOnly === true || latestExtra.postProcessingPending ||
            (latestExtra.translationSource === source && typeof latestExtra.translation === 'string' && latestExtra.translation.trim()) || stopped || run.cancelled || run.splitSuperseded ||
            split.cancelled() || !run.lease.enabled || messageOwners.get(ownerKey) !== run) return null;
      }
      const saved = await json(
        `${chatUrl(run.lease.chatId)}/messages/${encodeURIComponent(message.id)}/extra?swipeIndex=${message.activeSwipeIndex ?? 0}`,
        run.lease.headers,
        "PATCH",
        splitResult && result.translatedText === undefined
          ? { mallangPartialTranslation: { source, chunks: splitResult.chunks, targetLanguage: pendingEntry.targetLanguage } }
          : { translation: result.translatedText, translationSource: source, translationHidden: false,
              ...(split ? { mallangPartialTranslation: null } : {}), ...statePatch },
      );
      if (split) notifyPartial(run.lease.chatId, [saved]);
      return { ...saved, role: "assistant", id: message.id, content: current.content };
    };
    state.promise = Promise.resolve(completed?.promise)
      .catch(() => {})
      .then(work);
    pendingEntry.promise = state.promise;
    pendingTranslations.set(pendingKey, pendingEntry);
    try {
      return await state.promise;
    } catch (error) {
      if (!stopped)
        marinara.log.warn("확장 자동 번역에 실패했습니다. 수동 번역으로 다시 시도할 수 있습니다.", error);
      return null;
    } finally {
      if (pendingTranslations.get(pendingKey) === pendingEntry) pendingTranslations.delete(pendingKey);
    }
  };
  const finalizeMessages = async (run) => {
    if (stopped || run.cancelled || run.splitSuperseded || !run.lease.enabled || !run.messages.size) return [];
    const rows = await messageRows(run.lease.chatId, run.lease.headers);
    const messages = [];
    for (const candidate of run.messages.values()) {
      const key = `${run.lease.chatId}:${candidate.id}:${candidate.activeSwipeIndex ?? 0}`;
      if (!attempts.has(key) || messageOwners.get(`${run.lease.chatId}:${candidate.id}`) !== run) continue;
      // Split finalization already wrote the exact-source attempt marker. Do not
      // mark a newly edited source as attempted, nor repeat an extra PATCH.
      if (run.splitCandidate === key) continue;
      const current = rows.find((item) => item.id === candidate.id);
      if (!current || (current.activeSwipeIndex ?? 0) !== (candidate.activeSwipeIndex ?? 0)) continue;
      // Game's native browser fallback must not launch a second translation
      // after an OFF-mode rewrite, or after a failed extension attempt.
      const saved = await json(
        `${chatUrl(run.lease.chatId)}/messages/${encodeURIComponent(candidate.id)}/extra?swipeIndex=${candidate.activeSwipeIndex ?? 0}`,
        run.lease.headers,
        "PATCH",
        { automaticTranslationSource: current.content },
      );
      const published = run.publishedTranslations.get(`${candidate.id}:${candidate.activeSwipeIndex ?? 0}`);
      const publishedExtra = parse(published?.extra);
      const savedExtra = parse(saved?.extra);
      const sameVisibleMessage =
        published?.content === saved?.content &&
        ["translation", "translationSource", "translationHidden", "automaticTranslationSource"].every(
          (key) => publishedExtra[key] === savedExtra[key],
        );
      if (!sameVisibleMessage) messages.push({ type: "message_saved", data: saved });
    }
    return messages;
  };
  const trackGeneration = (response, run) => {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    const jobs = [];
    run.publishedTranslations = new Map();
    run.abort = new AbortController();
    let output;
    let buffer = "";
    let closed = false;
    let finished = false;
    let completionSeen = false;
    let completionTask;
    let tailKeepalive;
    // Engine 2.5.3's visible-tab SSE reader disconnects after 20 s without
    // bytes, even after its done event. Once upstream closes, a slow final
    // split translation no longer receives the server's 15 s keepalive.
    // Extend the transport only during that local tail; comments are ignored
    // by the native event parser and do not create API/model requests.
    const stopTailKeepalive = () => {
      if (tailKeepalive !== undefined) marinara.clearTimeout(tailKeepalive);
      tailKeepalive = undefined;
    };
    const startTailKeepalive = () => {
      if (closed || stopped || run.cancelled || run.splitSuperseded) return;
      tailKeepalive = marinara.setTimeout(() => {
        tailKeepalive = undefined;
        if (closed || stopped || run.cancelled || run.splitSuperseded) return;
        if (output.desiredSize > 0) output.enqueue(encoder.encode(": keepalive\n\n"));
        startTailKeepalive();
      }, 10_000);
    };
    const cancelRun = () => {
      stopTailKeepalive();
      run.cancelled = true;
      run.abort.abort();
      discardSplit(run);
    };
    abort.signal.addEventListener("abort", cancelRun, { once: true });
    const finish = async () => {
      if (finished) return;
      finished = true;
      abort.signal.removeEventListener("abort", cancelRun);
      discardSplit(run);
      if (splitRuns.get(run.lease.chatId) === run) splitRuns.delete(run.lease.chatId);
      await release(run.lease);
    };
    const publish = (event) => {
      if (!closed && !stopped && !run.cancelled)
        output.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    };
    const launch = (message, final) => {
      jobs.push(
        translateMessage(run, message, final)
          .then((saved) => {
            if (saved) {
              run.publishedTranslations.set(`${saved.id}:${saved.activeSwipeIndex ?? 0}`, saved);
              publish({ type: "message_saved", data: saved });
            }
          })
          .catch((error) => {
            if (!stopped && !run.cancelled) marinara.log.warn("확장 자동 번역 처리 실패", error);
          }),
      );
    };
    const complete = async () => {
      try {
        await Promise.all(jobs);
        for (const event of await finalizeMessages(run)) publish(event);
      } catch (error) {
        if (!stopped && !run.cancelled) marinara.log.warn("자동 번역 마무리 실패", error);
      } finally {
        await finish();
      }
    };
    const onEvent = (event) => {
      if (stopped || completionSeen) return;
      if (run.split) {
        if (event.type === "message_saved" && event.data?.role === "user" &&
            !run.input.continueMessageId && !run.input.regenerateMessageId &&
            typeof event.data.content === "string" && !run.splitHistory.some(row => row.id === event.data.id)) {
          run.splitHistory.push(event.data);
        }
        if (event.type === "token" && typeof event.data === "string" && !run.splitCandidate && !run.splitSuperseded && run.lease.enabled) {
          const visible = run.splitFilter.push(event.data).visible;
          if (visible) {
            run.splitSawTokens = true;
            run.split.append(visible);
          }
        } else if (event.type === "content_replace" || event.type === "text_rewrite") {
          // Stop speculative cuts at a rollback/rewrite. The final worker only
          // reuses exact, unambiguous spans of the persisted canonical reply.
          if (run.splitSawTokens) {
            run.split.seal();
            run.splitPreviewHidden = true;
            // A replacement frame for a fresh reply is the revised visible
            // source. A continuation replacement may contain only its suffix.
            const revised = event.type === "content_replace" && !run.input.continueMessageId
              ? event.data
              : event.type === "text_rewrite" && run.splitMessageId && event.data?.messageId === run.splitMessageId
                ? event.data.editedText : undefined;
            run.split.updatePreviewSource(revised);
          }
          run.splitFilter.reset();
        } else if (event.type === "group_turn" || event.type === "generation_discarded") {
          discardSplit(run);
        }
      }
      if (event.type === "message_saved" && event.data?.role === "assistant") {
        const message = event.data;
        if (run.split || parse(message.extra).mallangPartialTranslation) notifyPartial(run.lease.chatId, [message]);
        const key = `${message.id}:${message.activeSwipeIndex ?? 0}`;
        const ownerKey = `${run.lease.chatId}:${message.id}`;
        if (!messageOwners.has(ownerKey)) messageOwners.set(ownerKey, run);
        if (messageOwners.get(ownerKey) !== run) return;
        if (run.split) {
          const extra = parse(message.extra);
          if (typeof event.remainingContent === "string" || !eligibleSplitMessage(run, message) ||
              extra.hiddenFromUser === true || extra.commandOnly === true || extra.translationHidden === true ||
              (run.splitCandidate && run.splitCandidate !== `${run.lease.chatId}:${key}`)) discardSplit(run);
          else {
            run.splitCandidate = `${run.lease.chatId}:${key}`;
            run.splitMessageId = message.id;
            run.split.seal();
            // The saved row already identifies the correct reply. Reconcile
            // the visible preview before waiting for post-processing / GET.
            run.split.updatePreviewSource(message.content);
          }
        }
        run.messages.set(key, message);
        if (!run.afterProcessing) launch(message, false);
      }
      if (event.type === "done") {
        completionSeen = true;
        if (run.afterProcessing) for (const message of run.messages.values()) launch(message, true);
        completionTask = complete();
      }
      if (event.type === "error") {
        completionSeen = true;
        cancelRun();
        completionTask = complete();
      }
    };
    const emit = (controller, frame) => {
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        /* Keep protocol comments/sentinels. */
      }
      // Preserve generation events immediately. Translation runs in the SSE
      // background, like the Engine's illustration tail, without locking input.
      controller.enqueue(encoder.encode(`${frame}\n\n`));
      if (event) onEvent(event);
    };
    const body = new ReadableStream({
      start(controller) {
        output = controller;
      },
      async pull(controller) {
        try {
          while (true) {
            const result = await reader.read();
            buffer += decoder.decode(result.value, { stream: !result.done });
            let match;
            let emitted = false;
            while ((match = /\r?\n\r?\n/.exec(buffer))) {
              const frame = buffer.slice(0, match.index);
              buffer = buffer.slice(match.index + match[0].length);
              emit(controller, frame);
              emitted = true;
            }
            if (result.done) {
              if (buffer.trim()) emit(controller, buffer);
              // Only a clean EOF may use the idle/content-stability fallback.
              if (
                !completionSeen &&
                run.messages.size &&
                run.afterProcessing &&
                !stopped &&
                (await settled(run))
              ) {
                for (const message of run.messages.values()) launch(message, true);
              }
              // Only split-enabled runs need this new transport behavior.
              // Do not hold the stream open beyond the existing completion task.
              if (run.split && !finished) startTailKeepalive();
              try {
                await (completionTask || complete());
              } finally {
                stopTailKeepalive();
              }
              if (closed) return;
              closed = true;
              controller.close();
              return;
            }
            if (emitted) return;
          }
        } catch (error) {
          closed = true;
          cancelRun();
          await finish();
          controller.error(error);
        }
      },
      async cancel(reason) {
        closed = true;
        cancelRun();
        try {
          await reader.cancel(reason);
        } finally {
          await finish();
        }
      },
    });
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    headers.delete("Content-Encoding");
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };
  const settled = async (run) => {
    // Fallback only: hosts without a done event must report an idle generation
    // and two matching stored contents. A timer is only the polling interval.
    const deadline = Date.now() + 5000;
    let previous;
    while (!stopped && Date.now() < deadline) {
      const status = await json(
        `/api/generate/status/${encodeURIComponent(run.lease.chatId)}`,
        run.lease.headers,
      );
      const rows = await messageRows(run.lease.chatId, run.lease.headers);
      const signature = JSON.stringify(
        rows
          .filter((row) => [...run.messages.values()].some((m) => m.id === row.id))
          .map((row) => [row.id, row.activeSwipeIndex, row.content, parse(row.extra).postProcessingPending]),
      );
      const pending = rows.some(
        (row) =>
          run.messages.has(`${row.id}:${row.activeSwipeIndex ?? 0}`) &&
          parse(row.extra).postProcessingPending,
      );
      if (!status.active && !pending && signature === previous) return true;
      previous = status.active || pending ? undefined : signature;
      if (stopped) return false;
      await new Promise((resolve) => {
        const done = () => {
          marinara.clearTimeout(timer);
          abort.signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = marinara.setTimeout(done, 300);
        abort.signal.addEventListener("abort", done, { once: true });
      });
    }
    return false;
  };
  // Stock /translate has chat id, but no message id or role. Route only an
  // identifiable saved assistant source, never an unmatched draft/user input.
  // A cache miss needs one chat read; known OFF/invalid rules need no read.
  const manualRouting = async (value, input, init) => {
    if (value.provider !== "ai" || typeof value.chatId !== "string" || !value.chatId ||
        typeof value.text !== "string" || typeof value.connectionId !== "string" || !value.connectionId ||
        typeof marinara.estimateTextTokens !== "function" || typeof MARINARA_SPLIT_WORKER === "undefined") return null;
    const chatId = value.chatId;
    const headers = metadataHeaders(input, init);
    try {
      if (!routingMetadata.has(chatId)) rememberChat(await json(chatUrl(chatId), headers));
      const meta = routingMetadata.get(chatId);
      if (!meta || meta.translationProvider !== "ai" || meta.translationConnectionId !== value.connectionId) return null;
      const plan = modelPlan(meta, value.provider, value.connectionId);
      const selected = MARINARA_SPLIT_WORKER.selectTranslationConnection(plan, value.text);
      if (!selected || selected === value.connectionId) return null;
      const normalizeLang = v => typeof v === "string" ? v.trim().toLowerCase() : "";
      const outputLang = normalizeLang(meta.translationOutputTargetLang ?? meta.translationTargetLang ?? "en");
      const inputLang = normalizeLang(meta.translationInputTargetLang ?? meta.translationTargetLang ?? "en");
      if (normalizeLang(value.targetLanguage) !== outputLang) return null;
      const prompt = v => typeof v === "string" ? v.trim() : "";
      const outputPrompt = prompt(meta.translationOutputPrompt === undefined ? meta.translationPrompt : meta.translationOutputPrompt);
      const inputPrompt = prompt(meta.translationInputPrompt === undefined ? meta.translationPrompt : meta.translationInputPrompt);
      // If draft and response use the same request signature, the stock API
      // cannot tell them apart (a draft may copy a saved assistant message).
      // Do not route ambiguous calls or override an input-specific prompt.
      if (inputLang === outputLang &&
          (inputPrompt === outputPrompt || prompt(value.systemPrompt) !== outputPrompt)) return null;
      const rows = await messageRows(chatId, headers);
      // Match exact source (including the existing Game projection) without
      // guessing message ownership when more than one row is a candidate.
      const matches = rows.filter(row => row.content === value.text ||
        (meta.game && row.role === "assistant" && typeof row.content === "string" && typeof gameSource === "function" && gameSource(row) === value.text));
      if (matches.length !== 1 || matches[0].role !== "assistant" ||
          parse(matches[0].extra).hiddenFromUser === true || parse(matches[0].extra).commandOnly === true) return null;
      if (stopped || routingMetadata.get(chatId) !== meta) return null;
      return { body: { ...value, connectionId: selected }, rows, chatId, messageId: matches[0].id };
    } catch (error) {
      marinara.log.warn("모델 전환 설정을 확인하지 못해 기존 번역 연결을 사용합니다.", error);
      return null;
    }
  };

  // Explicit retry identifies the message, active swipe and source.
  const retryPartial = async (chatId, messageId, swipeIndex, source) => {
    await ready;
    if (stopped || !createSplitPreparation || typeof marinara.estimateTextTokens !== "function" ||
        typeof MARINARA_SPLIT_WORKER === "undefined" || retryRuns.has(chatId) ||
        leases.has(chatId) || splitRuns.has(chatId)) throw new Error("현재 채팅의 다른 작업이 끝난 뒤 재시도하세요.");
    const controller = new AbortController();
    const run = { controller, messageId, source };
    retryRuns.set(chatId, run);
    const valid = () => !stopped && !controller.signal.aborted && retryRuns.get(chatId) === run &&
      !leases.has(chatId) && !splitRuns.has(chatId);
    try {
      const headers = metadataHeaders();
      const chat = await json(chatUrl(chatId), headers);
      const meta = parse(chat.metadata);
      if (meta.translationProvider !== "ai" || !meta.translationConnectionId || chat.mode !== "roleplay")
        throw new Error("AI 번역 연결이 설정된 RP 채팅에서 재시도할 수 있습니다.");
      const targetLanguage = meta.translationOutputTargetLang?.trim() || meta.translationTargetLang?.trim() || "en";
      run.targetLanguage = targetLanguage;
      const status = await json("/api/generate/status/" + encodeURIComponent(chatId), headers);
      if (status.active || status.translating || !valid()) throw new Error("현재 채팅의 생성·번역이 끝난 뒤 재시도하세요.");
      const rows = await messageRows(chatId, headers);
      const index = rows.findIndex(row => row.id === messageId);
      if (index < 0 || (rows[index].activeSwipeIndex ?? 0) !== swipeIndex) throw new Error("스와이프가 변경되었습니다.");
      const message = await readSwipe(chatId, rows[index], headers);
      const extra = parse(message?.extra);
      if (!message || message.content !== source || typeof message._translationSwipeId !== "string" || !message._translationSwipeId)
        throw new Error("번역 대상 원문이 변경되었습니다.");
      const partial = MARINARA_SPLIT_WORKER.readPartialTranslation(message, extra, targetLanguage);
      if (!partial) throw new Error("재시도할 분할 번역이 없거나 대상 언어가 변경되었습니다.");
      const routing = MARINARA_SPLIT_WORKER.modelSwitchPlan(meta, { provider: "ai", connectionId: meta.translationConnectionId });
      if (!valid()) throw new Error("재시도가 중단되었습니다.");
      const session = await createSplitPreparation({
        lease: { chatId, headers, chat }, input: {}, abort: controller,
        splitHistory: rows.slice(0, index).filter(row => (row.role === "user" || row.role === "assistant") && typeof row.content === "string"),
      })();
      if (!session || !valid()) throw new Error("재시도가 중단되었습니다.");
      const result = await MARINARA_SPLIT_WORKER.retryPartialTranslation(partial, session, controller.signal, routing, valid);
      if (!result || !valid()) throw new Error("재시도가 중단되었습니다.");
      const modelState = result.translation === undefined ? {} :
        await MARINARA_SPLIT_WORKER.translationModelStatePatch(message, extra, result.lastConnectionId);
      // Recheck all identities and the exact saved partial before writing.
      // The stock PATCH is index-addressed, not atomic compare-and-set.
      const latestChat = await json(chatUrl(chatId), headers);
      const latestMeta = parse(latestChat.metadata);
      if (latestMeta.translationProvider !== "ai" ||
          (latestMeta.translationOutputTargetLang?.trim() || latestMeta.translationTargetLang?.trim() || "en") !== targetLanguage ||
          !valid()) throw new Error("번역 설정이 변경되어 저장하지 않았습니다.");
      const latestRows = await messageRows(chatId, headers);
      const latestRow = latestRows.find(row => row.id === messageId);
      if (!latestRow || (latestRow.activeSwipeIndex ?? 0) !== swipeIndex) throw new Error("스와이프가 변경되었습니다.");
      const latest = await readSwipe(chatId, latestRow, headers);
      const currentPartial = latest && MARINARA_SPLIT_WORKER.readPartialTranslation(latest, parse(latest.extra), targetLanguage);
      if (!latest || latest._translationSwipeId !== message._translationSwipeId || latest.content !== source ||
          !currentPartial || JSON.stringify(currentPartial) !== JSON.stringify(partial) || !valid())
        throw new Error("원문 또는 번역 상태가 변경되어 저장하지 않았습니다.");
      const saved = await json(
        chatUrl(chatId) + "/messages/" + encodeURIComponent(messageId) + "/extra?swipeIndex=" + swipeIndex,
        headers, "PATCH",
        result.translation === undefined
          ? { mallangPartialTranslation: { source, chunks: result.chunks, targetLanguage } }
          : { translation: result.translation, translationSource: source, translationHidden: false,
              mallangPartialTranslation: null, ...modelState },
      );
      if (!valid()) throw new Error("재시도가 중단되었습니다.");
      notifyPartial(chatId, [saved], "retry");
      return { complete: result.translation !== undefined, error: result.error, message: saved };
    } finally {
      if (retryRuns.get(chatId) === run) retryRuns.delete(chatId);
    }
  };
  const cleanup = async () => {
    stopped = true;
    routingMetadata.clear();
    for (const run of retryRuns.values()) run.controller.abort();
    abort.abort();
    await ready.catch(() => {});
    await Promise.all(
      [...leases.values()].map((lease) => {
        lease.count = 1;
        return release(lease);
      }),
    );
  };
  return {
    translationDisplayOnly(chatId) { return routingMetadata.get(chatId)?.translationDisplayOnly === true; },
    retryPartial,
    start(saved) {
      if (initialized) return ready;
      initialized = true;
      recovery = { ...(saved?.automaticTranslationRecovery || {}) };
      const initialization = (async () => {
        const headers = metadataHeaders();
        for (const [chatId, enabled] of Object.entries(recovery)) {
          try {
            // A disabled extension cannot clear its server storage. Remember
            // successful local restoration so a stale journal cannot undo a
            // later native ON/OFF change when the extension is re-enabled.
            if (confirmed[chatId] !== (enabled === true)) {
              await request(`${chatUrl(chatId)}/metadata`, headers, "PATCH", {
                autoTranslate: enabled === true,
              });
              confirmation(chatId, enabled === true);
            }
            delete recovery[chatId];
          } catch (error) {
            marinara.log.warn("이전 자동 번역 설정 복원을 재시도하지 못했습니다.", error);
          }
        }
        await remember();
        for (const chatId of Object.keys(confirmed)) if (!(chatId in recovery)) confirmation(chatId);
      })();
      initialization.then(markReady, (error) => {
        marinara.log.warn("자동 번역 복구 정보를 저장하지 못했습니다.", error);
        markReady();
      });
      return initialization;
    },
    async fetch(input, init, fallback) {
      if (stopped) return fetch(input, init);
      const url = new URL(
        typeof input === "string" || input instanceof URL ? String(input) : input.url,
        window.location.href,
      );
      const pathname = url.pathname.replace(/\/+$/, "");
      const method = String(init?.method || input?.method || "GET").toUpperCase();
      if (
        method === "PATCH" &&
        (pathname === `/api/personal-extensions/${encodeURIComponent(marinara.extension.id)}` ||
          pathname === "/api/personal-extensions/policy/external")
      ) {
        const value = parse(init?.body ?? (input instanceof Request ? await input.clone().text() : ""));
        if (value.enabled !== false) return fallback(input, init);
        await cleanup();
        try {
          const response = await fallback(input, init);
          if (!response.ok) {
            abort = new AbortController();
            stopped = false;
          }
          return response;
        } catch (error) {
          abort = new AbortController();
          stopped = false;
          throw error;
        }
      }
      // Storage initializes this controller through the same global fetch.
      // Unrelated APIs must bypass readiness, or storage.get/patch deadlocks.
      if (!/\/api\/(?:generate|chats|translate)(?:\/|$)/.test(pathname)) return fallback(input, init);
      await ready;
      const body = async () =>
        parse(init?.body ?? (input instanceof Request ? await input.clone().text() : ""));
      const statusMatch = pathname.match(/\/api\/generate\/status\/([^/]+)$/);
      if (method === "GET" && statusMatch && leases.get(decodeURIComponent(statusMatch[1]))?.enabled) {
        const response = await fallback(input, init);
        if (!response.ok) return response;
        // Keep Game's native browser fallback idle while this extension owns
        // the attempt, without delaying the generation's done event.
        return replaceJson(response, { ...(await response.json()), translating: true });
      }
      if (method === "POST" && /\/api\/generate(?:\/retry-agents)?$/.test(pathname)) {
        const value = await body();
        if (!value.chatId || value.impersonate || pathname.endsWith("/retry-agents"))
          return fallback(input, init);
        cancelRetry(value.chatId);
        const changedId = value.regenerateMessageId || value.continueMessageId;
        if (changedId) notifyPartial(value.chatId, [{ id: changedId }], "invalidate");
        const previousSplit = splitRuns.get(value.chatId);
        if (previousSplit) {
          previousSplit.splitSuperseded = true;
          discardSplit(previousSplit);
          splitRuns.delete(value.chatId);
        }
        const lease = await acquire(value.chatId, metadataHeaders(input, init));
        if (!lease) return fallback(input, init);
        if (stopped) {
          await release(lease);
          return fallback(input, init);
        }
        const run = {
          lease,
          input: value,
          messages: new Map(),
          afterProcessing: scopeFor(value.chatId).translateAfterPostProcessing === true,
        };
        for (const id of [value.regenerateMessageId, value.continueMessageId]) {
          if (id) messageOwners.set(`${value.chatId}:${id}`, run);
        }
        try {
          await setupSplit(run);
          const response = await fallback(input, init);
          if (
            !response.ok ||
            !response.body ||
            !response.headers.get("Content-Type")?.includes("text/event-stream")
          ) {
            discardSplit(run);
            if (splitRuns.get(value.chatId) === run) splitRuns.delete(value.chatId);
            await release(lease);
            return response;
          }
          return trackGeneration(response, run);
        } catch (error) {
          discardSplit(run);
          if (splitRuns.get(value.chatId) === run) splitRuns.delete(value.chatId);
          await release(lease);
          throw error;
        }
      }
      const metadataMatch = pathname.match(/\/api\/chats\/([^/]+)\/metadata$/);
      if (method === "PATCH" && metadataMatch) {
        const chatId = decodeURIComponent(metadataMatch[1]);
        const lease = leases.get(chatId);
        const value = await body();
        if (lease && Object.prototype.hasOwnProperty.call(value, "autoTranslate")) {
          return gate(chatId, async () => {
            const response = await fallback(input, {
              ...init,
              method,
              headers: headersFor(input, init),
              body: JSON.stringify({ ...value, autoTranslate: false }),
            });
            if (!response.ok) return response;
            lease.enabled = value.autoTranslate === true;
            if (!lease.enabled) {
              const run = splitRuns.get(chatId);
              if (run) { run.splitSuperseded = true; discardSplit(run); }
            }
            recovery[chatId] = lease.enabled;
            await remember();
            const chat = await response.json();
            rememberChat(chat);
            return replaceJson(response, visibleChat(chat));
          });
        }
      }
      if (method === "POST" && pathname.endsWith("/api/translate")) {
        const value = await body();
        const retry = retryRuns.get(value.chatId);
        if (retry && retry.source === value.text) cancelRetry(value.chatId);
        const pending = pendingTranslations.get(`${value.chatId}\n${value.text}`);
        if (
          pending &&
          pending.provider === value.provider &&
          pending.targetLanguage === value.targetLanguage
        ) {
          let saved;
          try {
            saved = await pending.promise;
          } catch {
            /* Keep the request single-flight even on failure. */
          }
          const savedExtra = parse(saved?.extra);
          if (saved?.extra && (!pending.split || (savedExtra.translationSource === value.text && typeof savedExtra.translation === "string" && savedExtra.translation.trim())))
            return new Response(JSON.stringify({ translatedText: savedExtra.translation }), {
              headers: { "Content-Type": "application/json" },
            });
          return new Response(
            JSON.stringify({ error: "자동 번역에 실패했습니다. 수동으로 다시 시도하세요." }),
            { status: 502, headers: { "Content-Type": "application/json" } },
          );
        }
        const routed = await manualRouting(value, input, init);
        if (routed) return fallback(input, { ...init, body: JSON.stringify(routed.body) },
          { chatId: routed.chatId, historyRows: routed.rows, messageId: routed.messageId });
      }
      const mutation = method !== "GET" && pathname.match(/^\/api\/chats\/([^/]+)\/(?:messages(?:\/|$)|metadata$)/);
      if (mutation) {
        const chatId = decodeURIComponent(mutation[1]);
        cancelRetry(chatId);
        const messageMutation = pathname.match(/^\/api\/chats\/[^/]+\/messages\/([^/]+)(?:\/|$)/);
        if (messageMutation) {
          const id = decodeURIComponent(messageMutation[1]);
          notifyPartial(chatId, ["bulk-delete", "bulk-hidden", "reassign-persona"].includes(id) ? [] : [{ id }], "invalidate");
        }
      }
      // Invalidate a changed settings snapshot before issuing the write.
      if (method !== "GET" && metadataMatch) routingMetadata.delete(decodeURIComponent(metadataMatch[1]));
      const response = await fallback(input, init);
      if (
        !response.ok ||
        !response.headers.get("Content-Type")?.includes("application/json") ||
        !pathname.includes("/api/chats")
      )
        return response;
      // Learn routing settings from normal native chat reads and writes.
      if (/^\/api\/chats(?:\/[^/]+(?:\/metadata)?)?$/.test(pathname)) {
        try {
          const payload = await response.clone().json();
          if (Array.isArray(payload)) for (const chat of payload) rememberChat(chat);
          else rememberChat(payload);
        } catch { /* Leave the native response untouched. */ }
      }
      // Observe existing transcript reads, including paged history. No polling,
      // additional history fetch, or changes to the native response.
      const transcript = method === "GET" && pathname.match(/^\/api\/chats\/([^/]+)\/messages$/);
      if (transcript && onPartialRows && typeof marinara.estimateTextTokens === "function") {
        try {
          const payload = await response.clone().json();
          const rows = Array.isArray(payload) ? payload : payload.messages;
          if (Array.isArray(rows)) notifyPartial(decodeURIComponent(transcript[1]), rows);
        } catch { /* Preserve the original response even when observation fails. */ }
      }
      // Only rewrite chat objects, preserving existing message and other responses.
      if (!leases.size) return response;
      const payload = await response.clone().json();
      if (Array.isArray(payload)) return replaceJson(response, payload.map(visibleChat));
      return payload?.metadata !== undefined ? replaceJson(response, visibleChat(payload)) : response;
    },
    cleanup,
    pagehide() {
      for (const run of retryRuns.values()) run.controller.abort();
      for (const run of splitRuns.values()) { run.splitSuperseded = true; discardSplit(run); }
      splitRuns.clear();
      for (const lease of leases.values())
        void request(
          `${chatUrl(lease.chatId)}/metadata`,
          lease.headers,
          "PATCH",
          { autoTranslate: lease.enabled },
          true,
        ).catch(() => {});
    },
  };
}
