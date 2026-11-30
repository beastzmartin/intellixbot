/** Votes, comments, suggestions, reactions, followers, files and the activity timeline. */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { CreateIdeaCommentDto, ToggleIdeaReactionDto, UpdateIdeaCommentDto } from '../dto/idea.dto';
import { IDEA_ATTACHMENT_ENTITY, MAX_IDEA_ATTACHMENT_BYTES } from '../ideas.constants';
import { IdeaCoreService } from './idea-core.service';
import { IdeasService } from './ideas.service';

const PERSON = { id: true, displayName: true, avatarUrl: true } as const;

@Injectable()
export class IdeaCollaborationService {
  constructor(
    private readonly core: IdeaCoreService,
    private readonly ideas: IdeasService,
    private readonly storage: PlatformStorageService,
  ) {}

  private get prisma() {
    return this.core.prisma;
  }

  private async people(ids: Array<string | null | undefined>) {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids.filter(Boolean) as string[])] } },
      select: PERSON,
    });
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Counters are recounted from the source rows, so concurrent writes cannot drift them. */
  private async recount(ideaId: string) {
    const [votes, comments, suggestions] = await Promise.all([
      this.prisma.ideaVote.count({ where: { ideaId } }),
      this.prisma.ideaComment.count({ where: { ideaId, kind: 'COMMENT', deletedAt: null } }),
      this.prisma.ideaComment.count({ where: { ideaId, kind: 'SUGGESTION', deletedAt: null } }),
    ]);
    await this.prisma.workspaceIdea.update({
      where: { id: ideaId },
      data: {
        voteCount: votes,
        commentCount: comments,
        suggestionCount: suggestions,
        discussionCount: comments + suggestions,
      },
    });
    return { voteCount: votes, commentCount: comments, suggestionCount: suggestions };
  }

  // ----- Votes -----

  async vote(userId: string, workspaceId: string, ideaId: string, on: boolean) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.vote, 'You cannot vote on this idea.');
    // The composite primary key allows one vote per person; repeating a vote changes nothing
    const changed = on
      ? (
          await this.prisma.ideaVote.createMany({
            data: [{ ideaId, userId }],
            skipDuplicates: true,
          })
        ).count
      : (await this.prisma.ideaVote.deleteMany({ where: { ideaId, userId } })).count;
    const counts = await this.recount(ideaId);
    if (changed) {
      await this.core.touch(idea, userId, on ? 'VOTED' : 'UNVOTED');
      if (on) {
        await this.core.notify(ideaId, [idea.authorId], userId, {
          type: 'IDEA_VOTED',
          title: 'Someone voted for your idea',
          body: idea.title,
          dedupe: `vote:${userId}`,
        });
      }
    }
    return { voted: on, voteCount: counts.voteCount };
  }

  async voters(userId: string, workspaceId: string, ideaId: string) {
    await this.core.context(userId, workspaceId, ideaId);
    const votes = await this.prisma.ideaVote.findMany({
      where: { ideaId },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const people = await this.people(votes.map((v) => v.userId));
    return votes.map((v) => ({ ...people.get(v.userId), votedAt: v.createdAt }));
  }

  // ----- Comments and suggestions -----

  async comments(userId: string, workspaceId: string, ideaId: string, kind: string, page = 1) {
    const { idea, actor } = await this.core.context(userId, workspaceId, ideaId);
    const type = kind === 'SUGGESTION' ? 'SUGGESTION' : 'COMMENT';
    const limit = 20;
    const where = { ideaId, kind: type, parentId: null };
    const [roots, total] = await Promise.all([
      this.prisma.ideaComment.findMany({
        where,
        include: { replies: { orderBy: { createdAt: 'asc' } } },
        orderBy: { createdAt: 'desc' },
        skip: (Math.max(1, page) - 1) * limit,
        take: limit,
      }),
      this.prisma.ideaComment.count({ where }),
    ]);
    const all = roots.flatMap((r) => [r, ...r.replies]);
    const [people, reactions] = await Promise.all([
      this.people(all.map((c) => c.authorId)),
      this.prisma.ideaReaction.findMany({ where: { targetId: { in: all.map((c) => c.id) } } }),
    ]);
    const shape = (c: any) => {
      const removed = Boolean(c.deletedAt);
      const own = c.authorId === userId;
      return {
        id: c.id,
        parentId: c.parentId,
        kind: c.kind,
        suggestionStatus: c.suggestionStatus,
        body: removed ? '' : c.body,
        removed,
        edited:
          !removed && c.updatedAt.getTime() - c.createdAt.getTime() > 2000 && c.kind === 'COMMENT',
        createdAt: c.createdAt,
        author: people.get(c.authorId) || null,
        reactions: this.ideas.groupReactions(
          reactions.filter((r) => r.targetId === c.id),
          userId,
        ),
        canEdit: !removed && own && !idea.archivedAt,
        canDelete: !removed && (own || actor.permissions.manage),
        canResolve:
          !removed &&
          c.kind === 'SUGGESTION' &&
          !c.parentId &&
          !idea.archivedAt &&
          (idea.authorId === userId || idea.assigneeId === userId || actor.permissions.manage),
      };
    };
    return {
      items: roots.map((r) => ({ ...shape(r), replies: r.replies.map(shape) })),
      meta: { page: Math.max(1, page), total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async addComment(userId: string, workspaceId: string, ideaId: string, dto: CreateIdeaCommentDto) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    let parent: any = null;
    if (dto.parentId) {
      parent = await this.prisma.ideaComment.findFirst({
        where: { id: dto.parentId, ideaId, deletedAt: null },
      });
      if (!parent)
        throw new NotFoundException({
          code: 'COMMENT_NOT_FOUND',
          message: 'That comment no longer exists.',
        });
    }
    // Replies share their thread's type; they are discussion, so they need comment rights
    const kind = parent ? parent.kind : dto.kind || 'COMMENT';
    const isSuggestion = kind === 'SUGGESTION' && !parent;
    this.core.require(
      isSuggestion ? can.suggest : can.comment,
      isSuggestion ? 'You cannot add suggestions here.' : 'You cannot comment here.',
    );
    const created = await this.prisma.ideaComment.create({
      data: {
        ideaId,
        authorId: userId,
        parentId: parent ? parent.parentId || parent.id : null,
        kind,
        suggestionStatus: isSuggestion ? 'OPEN' : null,
        body: dto.body.trim(),
      },
    });
    await this.recount(ideaId);
    await this.core.follow(ideaId, [userId]);
    await this.core.touch(
      idea,
      userId,
      isSuggestion ? 'SUGGESTED' : parent ? 'REPLIED' : 'COMMENTED',
      { commentId: created.id },
    );

    const mentioned = [...new Set(dto.mentionUserIds || [])];
    await this.core.notify(ideaId, mentioned, userId, {
      type: 'IDEA_MENTION',
      title: 'You were mentioned on an idea',
      body: `${idea.title}: ${created.body}`,
      dedupe: `mention:${created.id}`,
    });
    const others = [idea.authorId, parent?.authorId, ...(await this.core.followerIds(ideaId))];
    await this.core.notify(
      ideaId,
      others.filter((id) => id && !mentioned.includes(id)),
      userId,
      {
        type: isSuggestion ? 'IDEA_SUGGESTION' : 'IDEA_COMMENT',
        title: isSuggestion ? 'New suggestion on an idea' : 'New comment on an idea',
        body: `${idea.title}: ${created.body}`,
        dedupe: `comment:${created.id}`,
      },
    );
    return { id: created.id };
  }

  private async comment(ideaId: string, commentId: string) {
    const row = await this.prisma.ideaComment.findFirst({
      where: { id: commentId, ideaId, deletedAt: null },
    });
    if (!row)
      throw new NotFoundException({
        code: 'COMMENT_NOT_FOUND',
        message: 'That comment no longer exists.',
      });
    return row;
  }

  async updateComment(
    userId: string,
    workspaceId: string,
    ideaId: string,
    commentId: string,
    dto: UpdateIdeaCommentDto,
  ) {
    const { idea, actor, can } = await this.core.context(userId, workspaceId, ideaId);
    const row = await this.comment(ideaId, commentId);
    this.core.require(!idea.archivedAt, 'Restore the idea first.');
    if (dto.body !== undefined) {
      this.core.require(
        row.authorId === userId && can.comment,
        'You can only edit your own words.',
      );
    }
    if (dto.suggestionStatus !== undefined) {
      if (row.kind !== 'SUGGESTION' || row.parentId) {
        throw new BadRequestException({
          code: 'NOT_A_SUGGESTION',
          message: 'Only suggestions have a status.',
        });
      }
      this.core.require(
        idea.authorId === userId || idea.assigneeId === userId || actor.permissions.manage,
        'Only the idea owner can respond to suggestions.',
      );
    }
    await this.prisma.ideaComment.update({
      where: { id: row.id },
      data: {
        ...(dto.body !== undefined ? { body: dto.body.trim() } : {}),
        ...(dto.suggestionStatus !== undefined ? { suggestionStatus: dto.suggestionStatus } : {}),
      },
    });
    if (dto.suggestionStatus !== undefined) {
      await this.core.touch(idea, userId, `SUGGESTION_${dto.suggestionStatus}`, { commentId });
      await this.core.notify(ideaId, [row.authorId], userId, {
        type: 'IDEA_SUGGESTION_STATUS',
        title: `Your suggestion was marked ${dto.suggestionStatus.toLowerCase()}`,
        body: idea.title,
      });
    } else {
      await this.core.publish(idea);
    }
    return { success: true };
  }

  async deleteComment(userId: string, workspaceId: string, ideaId: string, commentId: string) {
    const { idea, actor } = await this.core.context(userId, workspaceId, ideaId);
    const row = await this.comment(ideaId, commentId);
    this.core.require(
      row.authorId === userId || actor.permissions.manage,
      'You cannot remove this.',
    );
    await this.prisma.ideaComment.update({
      where: { id: row.id },
      data: { deletedAt: new Date() },
    });
    await this.recount(ideaId);
    await this.core.touch(idea, userId, 'COMMENT_REMOVED', { commentId });
    return { success: true };
  }

  async toggleReaction(
    userId: string,
    workspaceId: string,
    ideaId: string,
    dto: ToggleIdeaReactionDto,
  ) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.comment, 'You cannot react to this idea.');
    if (dto.targetId !== ideaId) await this.comment(ideaId, dto.targetId);
    const key = { targetId: dto.targetId, userId, emoji: dto.emoji };
    const removed = await this.prisma.ideaReaction.deleteMany({ where: key });
    if (!removed.count)
      await this.prisma.ideaReaction.createMany({
        data: [{ ideaId, ...key }],
        skipDuplicates: true,
      });
    await this.core.publish(idea);
    return { active: !removed.count };
  }

  async setFollowing(userId: string, workspaceId: string, ideaId: string, following: boolean) {
    await this.core.context(userId, workspaceId, ideaId);
    if (following) await this.core.follow(ideaId, [userId]);
    else await this.prisma.ideaFollower.deleteMany({ where: { ideaId, userId } });
    return { following };
  }

  async activity(userId: string, workspaceId: string, ideaId: string) {
    await this.core.context(userId, workspaceId, ideaId);
    const rows = await this.prisma.ideaActivity.findMany({
      where: { ideaId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const people = await this.people(rows.map((r) => r.actorId));
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      detail: r.detail ? JSON.parse(r.detail) : null,
      createdAt: r.createdAt,
      actor: r.actorId ? people.get(r.actorId) || null : null,
    }));
  }

  // ----- Files -----

  private where(workspaceId: string, ideaId: string) {
    return { workspaceId, entityType: IDEA_ATTACHMENT_ENTITY, entityId: ideaId, deletedAt: null };
  }

  private async recountFiles(workspaceId: string, ideaId: string) {
    const attachmentCount = await this.prisma.storedFileAsset.count({
      where: this.where(workspaceId, ideaId),
    });
    await this.prisma.workspaceIdea.update({ where: { id: ideaId }, data: { attachmentCount } });
  }

  async attachments(userId: string, workspaceId: string, ideaId: string) {
    const { can } = await this.core.context(userId, workspaceId, ideaId);
    const rows = await this.prisma.storedFileAsset.findMany({
      where: this.where(workspaceId, ideaId),
      orderBy: { createdAt: 'desc' },
    });
    const people = await this.people(rows.map((r) => r.ownerUserId));
    return rows.map((r) => ({
      id: r.id,
      originalFileName: r.originalFileName,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      createdAt: r.createdAt,
      uploader: people.get(r.ownerUserId) || null,
      canDelete: r.ownerUserId === userId || can.edit,
    }));
  }

  async upload(userId: string, workspaceId: string, ideaId: string, file: any) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.comment || can.edit, 'You cannot add files to this idea.');
    if (!file?.buffer?.byteLength) {
      throw new BadRequestException({
        code: 'FILE_REQUIRED',
        message: 'Attach a file under form field "file".',
      });
    }
    if (file.buffer.byteLength > MAX_IDEA_ATTACHMENT_BYTES) {
      throw new BadRequestException({
        code: 'ATTACHMENT_TOO_LARGE',
        message: 'Files can be up to 25 MB.',
      });
    }
    if (
      (await this.prisma.storedFileAsset.count({ where: this.where(workspaceId, ideaId) })) >= 30
    ) {
      throw new BadRequestException({
        code: 'TOO_MANY_ATTACHMENTS',
        message: 'An idea can hold up to 30 files.',
      });
    }
    const stored = await this.storage.uploadFile({
      workspaceId,
      ownerUserId: userId,
      entityType: IDEA_ATTACHMENT_ENTITY,
      entityId: ideaId,
      originalFileName: file.originalname || 'file.bin',
      mimeType: file.mimetype || 'application/octet-stream',
      buffer: file.buffer,
      isPrivate: true,
    });
    await this.recountFiles(workspaceId, ideaId);
    await this.core.touch(idea, userId, 'FILE_ADDED', { name: stored.originalFileName });
    return { id: stored.assetId, originalFileName: stored.originalFileName };
  }

  private async asset(workspaceId: string, ideaId: string, assetId: string) {
    const row = await this.prisma.storedFileAsset.findFirst({
      where: { ...this.where(workspaceId, ideaId), id: assetId },
    });
    if (!row) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found.' });
    return row;
  }

  async download(userId: string, workspaceId: string, ideaId: string, assetId: string) {
    await this.core.context(userId, workspaceId, ideaId);
    const asset = await this.asset(workspaceId, ideaId, assetId);
    return { asset, buffer: await this.storage.downloadObject(asset) };
  }

  async removeAttachment(userId: string, workspaceId: string, ideaId: string, assetId: string) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    const asset = await this.asset(workspaceId, ideaId, assetId);
    this.core.require(asset.ownerUserId === userId || can.edit, 'You cannot remove this file.');
    // Kept in storage: the record is only marked removed, preserving history
    await this.prisma.storedFileAsset.update({
      where: { id: asset.id },
      data: { deletedAt: new Date() },
    });
    await this.recountFiles(workspaceId, ideaId);
    await this.core.touch(idea, userId, 'FILE_REMOVED', { name: asset.originalFileName });
    return { success: true };
  }
}
