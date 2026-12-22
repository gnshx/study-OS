import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import { OfflineBanner } from '../src/components/OfflineBanner';
import { createIdempotencyKey } from '../src/lib/api-client';
import {
  type AiThreadView,
  type BuddyMemoryRecord,
  type BuddyProposalView,
  type BuddySuggestionResponse,
  type NotebookView,
  type ThreadMessageView,
  mobileApi,
} from '../src/lib/endpoints';
import { colors, radius, spacing } from '../src/theme';

type BuddyTab = 'chat' | 'proposals' | 'memory';

export default function BuddyScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [tab, setTab] = useState<BuddyTab>('chat');
  const [error, setError] = useState<string | null>(null);

  // Chat / Threads state
  const [notebooks, setNotebooks] = useState<NotebookView[]>([]);
  const [selectedNotebookId, setSelectedNotebookId] = useState<string | null>(null);
  const [threads, setThreads] = useState<AiThreadView[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ThreadMessageView[]>([]);
  const [chatLoading, setChatLoading] = useState(true);
  const [chatInput, setChatInput] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);

  // Proposals state
  const [proposals, setProposals] = useState<BuddyProposalView[]>([]);
  const [suggestionPrompt, setSuggestionPrompt] = useState('');
  const [lastSuggestion, setLastSuggestion] = useState<BuddySuggestionResponse | null>(null);
  const [proposalsLoading, setProposalsLoading] = useState(false);
  const [requestingSuggestion, setRequestingSuggestion] = useState(false);
  const [actingProposalId, setActingProposalId] = useState<string | null>(null);

  // Memory state
  const [memoryConsent, setMemoryConsent] = useState(false);
  const [memoryItems, setMemoryItems] = useState<BuddyMemoryRecord[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const loadThreadsForNotebook = useCallback(async (notebookId: string) => {
    const detail = await mobileApi.getNotebook(notebookId);
    setThreads(detail.threads);
    const nextThread = detail.threads[0] ?? null;
    setSelectedThreadId(nextThread ? nextThread.id : null);
    if (nextThread) {
      const msgRes = await mobileApi.listThreadMessages(nextThread.id);
      setMessages(msgRes.data);
    } else {
      setMessages([]);
    }
  }, []);

  const loadChat = useCallback(async () => {
    setChatLoading(true);
    setError(null);
    try {
      const res = await mobileApi.listNotebooks();
      setNotebooks(res.data);
      const first = res.data[0] ?? null;
      if (first) {
        setSelectedNotebookId(first.id);
        await loadThreadsForNotebook(first.id);
      } else {
        setSelectedNotebookId(null);
        setThreads([]);
        setSelectedThreadId(null);
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load StudyBuddy threads.');
    } finally {
      setChatLoading(false);
    }
  }, [loadThreadsForNotebook]);

  const loadProposals = useCallback(async () => {
    setProposalsLoading(true);
    setError(null);
    try {
      const res = await mobileApi.listBuddyProposals();
      setProposals(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load StudyBuddy proposals.');
    } finally {
      setProposalsLoading(false);
    }
  }, []);

  const loadMemory = useCallback(async () => {
    setMemoryLoading(true);
    setError(null);
    try {
      const res = await mobileApi.getBuddyMemory();
      setMemoryConsent(res.consentEnabled);
      setMemoryItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load StudyBuddy memory.');
    } finally {
      setMemoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'chat') {
      void loadChat();
    } else if (tab === 'proposals') {
      void loadProposals();
    } else {
      void loadMemory();
    }
  }, [tab, loadChat, loadProposals, loadMemory]);

  const handleSelectThread = async (threadId: string) => {
    setSelectedThreadId(threadId);
    setError(null);
    try {
      const msgRes = await mobileApi.listThreadMessages(threadId);
      setMessages(msgRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load messages.');
    }
  };

  const handleCreateNotebookAndThread = async () => {
    setError(null);
    try {
      const nb = await mobileApi.createNotebook('StudyBuddy Notebook');
      setNotebooks((prev) => [nb, ...prev]);
      setSelectedNotebookId(nb.id);
      const thread = await mobileApi.createThread(nb.id, 'buddy');
      setThreads([thread]);
      setSelectedThreadId(thread.id);
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create notebook.');
    }
  };

  const handleCreateThread = async () => {
    if (!selectedNotebookId) return;
    setError(null);
    try {
      const thread = await mobileApi.createThread(selectedNotebookId, 'buddy');
      setThreads((prev) => [thread, ...prev]);
      setSelectedThreadId(thread.id);
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create thread.');
    }
  };

  const sendMessageContent = async (rawContent: string) => {
    const content = rawContent.trim();
    if (!selectedThreadId || content.length === 0) return;

    setSendingMessage(true);
    setError(null);
    setFailedPrompt(null);
    try {
      await mobileApi.postThreadMessage(
        selectedThreadId,
        content,
        createIdempotencyKey('buddy-msg'),
      );
      setChatInput('');
      const refreshed = await mobileApi.listThreadMessages(selectedThreadId);
      setMessages(refreshed.data);
    } catch (err) {
      setFailedPrompt(content);
      setError(err instanceof Error ? err.message : 'Message failed to send.');
    } finally {
      setSendingMessage(false);
    }
  };

  const handleAskSuggestion = async () => {
    setRequestingSuggestion(true);
    setError(null);
    try {
      const res = await mobileApi.createBuddySuggestion(suggestionPrompt);
      setLastSuggestion(res);
      setSuggestionPrompt('');
      setProposals((prev) => [res.proposal, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate suggestion.');
    } finally {
      setRequestingSuggestion(false);
    }
  };

  const handleConfirmProposal = async (id: string) => {
    setActingProposalId(id);
    setError(null);
    try {
      const res = await mobileApi.confirmBuddyProposal(id, createIdempotencyKey('buddy-confirm'));
      setProposals((prev) => prev.map((p) => (p.id === id ? res.proposal : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm proposal.');
    } finally {
      setActingProposalId(null);
    }
  };

  const handleRejectProposal = async (id: string) => {
    setActingProposalId(id);
    setError(null);
    try {
      const updated = await mobileApi.rejectBuddyProposal(id);
      setProposals((prev) => prev.map((p) => (p.id === id ? updated : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reject proposal.');
    } finally {
      setActingProposalId(null);
    }
  };

  const handleDeleteMemory = async (key: string) => {
    setDeletingKey(key);
    setError(null);
    try {
      await mobileApi.deleteBuddyMemory(key);
      setMemoryItems((prev) => prev.filter((item) => item.key !== key));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete memory item.');
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <ScrollView contentContainerStyle={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.heading, { color: palette.text }]}>StudyBuddy</Text>

      <View style={styles.tabRow}>
        {(['chat', 'proposals', 'memory'] as const).map((item) => {
          const active = tab === item;
          return (
            <Pressable
              key={item}
              onPress={() => setTab(item)}
              style={[
                styles.tabBtn,
                {
                  backgroundColor: active ? palette.accent : palette.surface,
                  borderColor: active ? palette.accent : palette.border,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? palette.accentText : palette.text,
                  fontSize: 13,
                  fontWeight: '600',
                }}
              >
                {item === 'chat' ? 'Threads' : item === 'proposals' ? 'Proposals' : 'Memory'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <OfflineBanner visible={Boolean(error)} message={error ?? undefined} />

      {tab === 'chat' ? (
        <View style={styles.section}>
          {chatLoading ? (
            <ActivityIndicator color={palette.accent} />
          ) : notebooks.length === 0 ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={{ color: palette.text, fontWeight: '600' }}>No notebooks yet</Text>
              <Text style={{ color: palette.textMuted, fontSize: 13 }}>
                Create a personal notebook to start grounded StudyBuddy threads with citations.
              </Text>
              <Pressable
                style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
                onPress={() => void handleCreateNotebookAndThread()}
              >
                <Text style={{ color: palette.accentText, fontWeight: '600' }}>
                  Create notebook & thread
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.threadHeader}>
                <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                  Notebook: {notebooks.find((n) => n.id === selectedNotebookId)?.title ?? 'Notebook'}
                </Text>
                <Pressable
                  style={[styles.smallBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
                  onPress={() => void handleCreateThread()}
                >
                  <Text style={{ color: palette.accent, fontSize: 12, fontWeight: '600' }}>
                    + New thread
                  </Text>
                </Pressable>
              </View>

              {threads.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                  {threads.map((t, idx) => {
                    const active = t.id === selectedThreadId;
                    return (
                      <Pressable
                        key={t.id}
                        onPress={() => void handleSelectThread(t.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? palette.accent : palette.surface,
                            borderColor: active ? palette.accent : palette.border,
                          },
                        ]}
                      >
                        <Text style={{ color: active ? palette.accentText : palette.text, fontSize: 12 }}>
                          {t.purpose.toUpperCase()} #{idx + 1}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : (
                <Text style={{ color: palette.textMuted, fontSize: 13 }}>
                  No threads in this notebook yet. Tap &ldquo;+ New thread&rdquo; to start.
                </Text>
              )}

              {selectedThreadId ? (
                <View style={styles.section}>
                  {messages.length === 0 ? (
                    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                      <Text style={{ color: palette.textMuted, fontSize: 13 }}>
                        Ask a question grounded in your notebook sources. If sources do not support
                        an answer, StudyBuddy will truthfully abstain.
                      </Text>
                    </View>
                  ) : (
                    messages.map((msg) => (
                      <View
                        key={msg.id}
                        style={[
                          styles.card,
                          {
                            backgroundColor:
                              msg.role === 'user' ? palette.surfaceMuted : palette.surface,
                            borderColor: palette.border,
                          },
                        ]}
                      >
                        <View style={styles.msgHeader}>
                          <Text style={{ color: palette.textMuted, fontSize: 11, fontWeight: '600' }}>
                            {msg.role === 'user' ? 'You' : 'StudyBuddy'}
                          </Text>
                          {msg.role === 'assistant' && msg.answerStatus ? (
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: '600',
                                color:
                                  msg.answerStatus === 'grounded'
                                    ? palette.success
                                    : msg.answerStatus === 'abstained'
                                      ? palette.warn
                                      : palette.danger,
                              }}
                            >
                              {msg.answerStatus === 'grounded'
                                ? 'Grounded'
                                : msg.answerStatus === 'abstained'
                                  ? 'Abstained'
                                  : 'Failed'}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={{ color: palette.text, fontSize: 14, lineHeight: 20 }}>
                          {msg.content}
                        </Text>
                        {msg.citations.length > 0 ? (
                          <View style={styles.citationWrap}>
                            {msg.citations.map((cit) => (
                              <View
                                key={`${msg.id}-${cit.ordinal}`}
                                style={[
                                  styles.citationChip,
                                  {
                                    backgroundColor: palette.surfaceMuted,
                                    borderColor: cit.citationUnavailable
                                      ? palette.warn
                                      : palette.accent,
                                  },
                                ]}
                              >
                                <Text style={{ color: palette.text, fontSize: 11, fontWeight: '600' }}>
                                  [{cit.ordinal}]
                                  {cit.pageStart ? ` p.${cit.pageStart}` : ''}
                                  {cit.pageEnd && cit.pageEnd !== cit.pageStart
                                    ? `-${cit.pageEnd}`
                                    : ''}
                                  {cit.citationUnavailable ? ' (unavailable)' : ''}
                                </Text>
                                {cit.excerpt ? (
                                  <Text
                                    numberOfLines={2}
                                    style={{ color: palette.textMuted, fontSize: 11 }}
                                  >
                                    {cit.excerpt}
                                  </Text>
                                ) : null}
                              </View>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    ))
                  )}

                  {failedPrompt ? (
                    <Pressable
                      style={[styles.smallBtn, { borderColor: palette.danger, backgroundColor: palette.surface }]}
                      onPress={() => void sendMessageContent(failedPrompt)}
                    >
                      <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '600' }}>
                        Retry last message
                      </Text>
                    </Pressable>
                  ) : null}

                  <View style={styles.inputRow}>
                    <TextInput
                      value={chatInput}
                      onChangeText={setChatInput}
                      placeholder="Ask about your notebook sources..."
                      placeholderTextColor={palette.textMuted}
                      multiline
                      style={[
                        styles.input,
                        styles.flexInput,
                        { borderColor: palette.border, color: palette.text, backgroundColor: palette.surface },
                      ]}
                    />
                    <Pressable
                      disabled={sendingMessage || chatInput.trim().length === 0}
                      style={[
                        styles.sendBtn,
                        {
                          backgroundColor: palette.accent,
                          opacity: sendingMessage || chatInput.trim().length === 0 ? 0.5 : 1,
                        },
                      ]}
                      onPress={() => void sendMessageContent(chatInput)}
                    >
                      <Text style={{ color: palette.accentText, fontWeight: '600', fontSize: 13 }}>
                        {sendingMessage ? '...' : 'Send'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {tab === 'proposals' ? (
        <View style={styles.section}>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={{ color: palette.text, fontWeight: '600', fontSize: 14 }}>
              Request a next-step proposal
            </Text>
            <TextInput
              value={suggestionPrompt}
              onChangeText={setSuggestionPrompt}
              placeholder="e.g. Plan a focus session or add a task"
              placeholderTextColor={palette.textMuted}
              style={[styles.input, { borderColor: palette.border, color: palette.text, backgroundColor: palette.bg }]}
            />
            <Pressable
              disabled={requestingSuggestion}
              style={[styles.primaryBtn, { backgroundColor: palette.accent, opacity: requestingSuggestion ? 0.6 : 1 }]}
              onPress={() => void handleAskSuggestion()}
            >
              <Text style={{ color: palette.accentText, fontWeight: '600' }}>
                {requestingSuggestion ? 'Generating...' : 'Get suggestion'}
              </Text>
            </Pressable>
            {lastSuggestion ? (
              <View style={[styles.nestedBox, { backgroundColor: palette.surfaceMuted, borderColor: palette.border }]}>
                <Text style={{ color: palette.text, fontSize: 13, fontWeight: '600' }}>
                  {lastSuggestion.suggestionText}
                </Text>
                <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                  {lastSuggestion.rationale}
                </Text>
              </View>
            ) : null}
          </View>

          {proposalsLoading ? (
            <ActivityIndicator color={palette.accent} />
          ) : proposals.length === 0 ? (
            <Text style={{ color: palette.textMuted, fontSize: 13 }}>
              No proposals yet. Ask StudyBuddy for a next step above.
            </Text>
          ) : (
            proposals.map((p) => {
              const title =
                typeof p.inputJson.title === 'string' ? p.inputJson.title : p.actionType;
              const isPending = p.status === 'proposed';
              const busy = actingProposalId === p.id;
              return (
                <View
                  key={p.id}
                  style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  <View style={styles.msgHeader}>
                    <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600', flex: 1 }}>
                      {title}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '600',
                        color:
                          p.status === 'applied'
                            ? palette.success
                            : p.status === 'proposed'
                              ? palette.accent
                              : palette.textMuted,
                      }}
                    >
                      {p.status}
                    </Text>
                  </View>
                  <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                    Action: {p.actionType}
                  </Text>
                  {isPending ? (
                    <View style={styles.actionRow}>
                      <Pressable
                        disabled={busy}
                        style={[styles.actionBtn, { backgroundColor: palette.accent, opacity: busy ? 0.6 : 1 }]}
                        onPress={() => void handleConfirmProposal(p.id)}
                      >
                        <Text style={{ color: palette.accentText, fontSize: 13, fontWeight: '600' }}>
                          {busy ? 'Working...' : 'Confirm'}
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={busy}
                        style={[styles.actionBtn, { borderWidth: 1, borderColor: palette.border, opacity: busy ? 0.6 : 1 }]}
                        onPress={() => void handleRejectProposal(p.id)}
                      >
                        <Text style={{ color: palette.danger, fontSize: 13, fontWeight: '600' }}>
                          Reject
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      ) : null}

      {tab === 'memory' ? (
        <View style={styles.section}>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={{ color: palette.text, fontWeight: '600', fontSize: 14 }}>
              Consented Memory: {memoryConsent ? 'Enabled' : 'Disabled'}
            </Text>
            <Text style={{ color: palette.textMuted, fontSize: 12 }}>
              You can delete stored items at any time, even when memory consent is disabled.
            </Text>
          </View>

          {memoryLoading ? (
            <ActivityIndicator color={palette.accent} />
          ) : memoryItems.length === 0 ? (
            <Text style={{ color: palette.textMuted, fontSize: 13 }}>
              No memory items stored.
            </Text>
          ) : (
            memoryItems.map((item) => (
              <View
                key={item.key}
                style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <View style={styles.msgHeader}>
                  <Text style={{ color: palette.text, fontWeight: '600', fontSize: 14 }}>
                    {item.key}
                  </Text>
                  <Pressable
                    disabled={deletingKey === item.key}
                    onPress={() => void handleDeleteMemory(item.key)}
                  >
                    <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '600' }}>
                      {deletingKey === item.key ? 'Deleting...' : 'Delete'}
                    </Text>
                  </Pressable>
                </View>
                <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                  {JSON.stringify(item.valueJson)}
                </Text>
                <Text style={{ color: palette.textMuted, fontSize: 11 }}>
                  Updated {item.updatedAt.slice(0, 10)}
                </Text>
              </View>
            ))
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: spacing.md, gap: spacing.sm },
  heading: { fontSize: 22, fontWeight: '700' },
  tabRow: { flexDirection: 'row', gap: spacing.sm },
  tabBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  section: { gap: spacing.sm },
  card: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs + 2 },
  threadHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chipRow: { gap: spacing.xs + 2, paddingVertical: spacing.xs },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: spacing.md, paddingVertical: spacing.xs + 2 },
  smallBtn: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.sm + 2, paddingVertical: spacing.xs + 2, alignSelf: 'flex-start' },
  msgHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  citationWrap: { gap: spacing.xs, marginTop: spacing.xs },
  citationChip: { borderWidth: 1, borderRadius: radius.sm, padding: spacing.xs + 2, gap: 2 },
  inputRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' },
  input: { borderWidth: 1, borderRadius: radius.sm, padding: spacing.sm + 2, fontSize: 14 },
  flexInput: { flex: 1, maxHeight: 100 },
  sendBtn: { borderRadius: radius.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 4 },
  primaryBtn: { borderRadius: radius.sm, padding: spacing.md, alignItems: 'center' },
  nestedBox: { borderWidth: 1, borderRadius: radius.sm, padding: spacing.sm, gap: 4 },
  actionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  actionBtn: { flex: 1, borderRadius: radius.sm, paddingVertical: spacing.sm, alignItems: 'center' },
});
