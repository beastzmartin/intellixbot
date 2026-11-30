'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  MessageSquare,
  Send,
  Search,
  Lock,
  Globe,
  Pin,
  Trash2,
  CornerDownRight,
  CheckCheck,
  AlertTriangle,
  Smile,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { projectsApi, ProjectCommentRecord, ContentVisibility } from '@/lib/api/projects.api';
import { clientsApi, ProjectClientLink } from '@/lib/api/clients.api';
import { useAuth } from '@/lib/auth/AuthContext';

interface ProjectCommentsTabProps {
  projectId: string;
  canComment?: boolean;
  canModerate?: boolean;
  onCountChanged?: (count: number) => void;
}

const REACTION_EMOJIS = ['👍', '❤️', '🎉', '👀', '🚀'];

export function ProjectCommentsTab({
  projectId,
  canComment = true,
  canModerate = false,
  onCountChanged,
}: ProjectCommentsTabProps) {
  const { user } = useAuth();
  const [comments, setComments] = useState<ProjectCommentRecord[]>([]);
  const [projectClients, setProjectClients] = useState<ProjectClientLink[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [search, setSearch] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState('');
  const [loading, setLoading] = useState(true);

  // Composer state
  const [content, setContent] = useState('');
  const [visibility, setVisibility] = useState<ContentVisibility>('INTERNAL_ONLY');
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  const [replyingTo, setReplyingTo] = useState<ProjectCommentRecord | null>(null);
  const [posting, setPosting] = useState(false);

  const loadComments = useCallback(async () => {
    try {
      setLoading(true);
      const [res, clientData] = await Promise.all([
        projectsApi.getComments(projectId, {
          search: search || undefined,
          visibility: visibilityFilter || undefined,
        }).catch(() => ({ comments: [], unreadCount: 0 })),
        clientsApi.listProjectClients(projectId).catch(() => ({ clients: [] })),
      ]);
      setComments(res.comments || []);
      setUnreadCount(res.unreadCount || 0);
      setProjectClients((clientData.clients || []).filter((c) => c.status === 'ACTIVE'));
      onCountChanged?.((res.comments || []).length);
    } catch {
      setComments([]);
    } finally {
      setLoading(false);
    }
  }, [projectId, search, visibilityFilter, onCountChanged]);

  useEffect(() => {
    loadComments();
  }, [loadComments]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    try {
      setPosting(true);
      await projectsApi.createComment(projectId, {
        content: content.trim(),
        parentCommentId: replyingTo?.id || undefined,
        visibility,
        visibleClientIds: visibility === 'SELECTED_CLIENTS' ? selectedClientIds : undefined,
      });
      setContent('');
      setReplyingTo(null);
      await loadComments();
    } finally {
      setPosting(false);
    }
  };

  const renderComment = (c: ProjectCommentRecord, isReply = false) => (
    <div
      key={c.id}
      className={`rounded-xl border p-3.5 space-y-2 ${
        c.visibility === 'INTERNAL_ONLY'
          ? 'border-border bg-card'
          : 'border-amber-500/30 bg-amber-500/5'
      } ${isReply ? 'ml-6 sm:ml-10' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Avatar name={c.author?.displayName || 'User'} src={c.author?.avatarUrl || undefined} size="sm" />
          <span className="text-xs font-bold text-foreground">{c.author?.displayName || 'Member'}</span>
          {c.author?.accountType === 'EXTERNAL_CLIENT' && (
            <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600">
              Client
            </Badge>
          )}
          {c.visibility === 'INTERNAL_ONLY' ? (
            <Badge variant="secondary" className="text-[10px] gap-1">
              <Lock className="w-2.5 h-2.5" /> Internal Only
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px] gap-1 border-amber-500/40 text-amber-700 dark:text-amber-300">
              <Globe className="w-2.5 h-2.5" />
              {c.visibility === 'SELECTED_CLIENTS' ? 'Selected Clients' : 'Client Visible'}
            </Badge>
          )}
          {c.isPinned && (
            <Badge variant="secondary" className="text-[10px] gap-1 text-primary">
              <Pin className="w-2.5 h-2.5" /> Pinned
            </Badge>
          )}
          <span className="text-[10px] text-muted-foreground font-mono">
            {new Date(c.createdAt).toLocaleString()}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {!isReply && canModerate && (
            <button
              type="button"
              onClick={async () => {
                await projectsApi.togglePinComment(projectId, c.id);
                await loadComments();
              }}
              className="p-1 rounded hover:bg-muted text-muted-foreground"
              title="Pin / Unpin"
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
          )}
          {(c.authorId === user?.id || canModerate) && (
            <button
              type="button"
              onClick={async () => {
                await projectsApi.deleteComment(projectId, c.id);
                await loadComments();
              }}
              className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
              title="Delete comment"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">{c.content}</p>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1 flex-wrap">
          {REACTION_EMOJIS.map((emoji) => {
            const matches = (c.reactions || []).filter((r) => r.emoji === emoji);
            const iReacted = matches.some((r) => r.userId === user?.id);
            return (
              <button
                key={emoji}
                type="button"
                onClick={async () => {
                  await projectsApi.toggleCommentReaction(projectId, c.id, emoji);
                  await loadComments();
                }}
                className={`px-1.5 py-0.5 rounded-full text-[11px] border transition-colors ${
                  iReacted
                    ? 'border-primary bg-primary/10 text-primary font-semibold'
                    : matches.length > 0
                    ? 'border-border bg-muted/40'
                    : 'border-transparent text-muted-foreground hover:border-border hover:bg-muted/30'
                }`}
              >
                {emoji} {matches.length > 0 ? matches.length : ''}
              </button>
            );
          })}
        </div>

        {!isReply && canComment && (
          <button
            type="button"
            onClick={() => {
              setReplyingTo(c);
              setVisibility(c.visibility);
            }}
            className="text-[11px] font-semibold text-primary hover:underline flex items-center gap-1"
          >
            <CornerDownRight className="w-3 h-3" /> Reply
          </button>
        )}
      </div>

      {c.replies && c.replies.length > 0 && (
        <div className="space-y-2 pt-2">
          {c.replies.map((r) => renderComment(r, true))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search project discussions..."
              className="w-full h-8 rounded-lg border border-border bg-input pl-8 pr-3 text-xs"
            />
          </div>
          <select
            value={visibilityFilter}
            onChange={(e) => setVisibilityFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
          >
            <option value="">All Messages</option>
            <option value="INTERNAL_ONLY">Internal Team Only</option>
            <option value="CLIENT_VISIBLE">Client Visible</option>
          </select>
        </div>

        {unreadCount > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await projectsApi.markCommentsRead(projectId);
              setUnreadCount(0);
            }}
            className="h-8 text-xs gap-1"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark Read ({unreadCount})</span>
          </Button>
        )}
      </div>

      {/* Composer */}
      {canComment && (
        <Card className="p-4 space-y-3">
          {replyingTo && (
            <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-1.5 text-xs">
              <span>
                Replying to <strong>{replyingTo.author?.displayName}</strong>
              </span>
              <button
                type="button"
                onClick={() => setReplyingTo(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                Cancel
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-2.5">
            <textarea
              rows={3}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Share a project update, decision, @mention, or client discussion..."
              className="w-full rounded-xl border border-border bg-input p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
            />

            {visibility !== 'INTERNAL_ONLY' && (
              <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Client-visible comment: external clients connected to this project will see this message in the Client Portal.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as ContentVisibility)}
                  className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs font-medium"
                >
                  <option value="INTERNAL_ONLY">🔒 Internal Team Only</option>
                  <option value="CLIENT_VISIBLE">🌐 Visible to Connected Clients</option>
                  {projectClients.length > 0 && (
                    <option value="SELECTED_CLIENTS">👤 Selected Clients Only</option>
                  )}
                </select>

                {visibility === 'SELECTED_CLIENTS' && (
                  <div className="flex flex-wrap gap-1.5">
                    {projectClients.map((pc) => (
                      <label key={pc.clientId} className="flex items-center gap-1 px-2 py-1 rounded border border-border text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedClientIds.includes(pc.clientId)}
                          onChange={(e) =>
                            setSelectedClientIds(
                              e.target.checked
                                ? [...selectedClientIds, pc.clientId]
                                : selectedClientIds.filter((x) => x !== pc.clientId),
                            )
                          }
                        />
                        <span>{pc.client.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <Button type="submit" size="sm" isLoading={posting} disabled={!content.trim()} className="gap-1.5 text-xs">
                <Send className="w-3.5 h-3.5" />
                <span>{replyingTo ? 'Post Reply' : 'Post Comment'}</span>
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Feed */}
      {loading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Loading project comments...</div>
      ) : comments.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center bg-card/40">
          <MessageSquare className="w-8 h-8 text-muted-foreground mx-auto mb-2 opacity-50" />
          <p className="text-xs text-muted-foreground">
            No project discussions yet. Start an internal conversation or post a client-visible update above.
          </p>
        </div>
      ) : (
        <div className="space-y-3">{comments.map((c) => renderComment(c))}</div>
      )}
    </div>
  );
}
