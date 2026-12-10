import type { Db, Tx } from '../../config/database.js';
import { AppError } from '../../common/errors/app-error.js';
import { can } from '../../common/middleware/rbac.js';
import { normaliseEmail, randomCode } from '../../common/utils/crypto.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { availability, CLOSED_MESSAGES } from '../registrations/availability.js';
import type { Actor } from '../registrations/registrations.service.js';

const TEAM_INCLUDE = {
  event: { select: { id: true, title: true, slug: true, minTeamSize: true, maxTeamSize: true } },
  members: { select: { id: true, memberRole: true, createdAt: true, user: { select: { id: true, fullName: true, email: true, institution: true } } }, orderBy: { createdAt: 'asc' as const } },
  registrations: { where: { registrationStatus: { not: 'CANCELLED' as const } }, select: { id: true, registrationNumber: true, registrationStatus: true, paymentStatus: true } },
};

/**
 * Teams for team events. The leader creates the team, then adds members by
 * email (they need an account) or shares the team code so members join
 * themselves, and finally registers the team via POST /registrations.
 */
export class TeamsService {
  constructor(private readonly db: Db) {}

  async create(userId: string, input: { eventId: string; teamName: string }) {
    return this.db.$transaction(async (tx) => {
      const event = await tx.event.findUnique({ where: { id: input.eventId } });
      if (!event || !['PUBLISHED'].includes(event.status)) throw AppError.notFound('Event');
      if (!event.isTeamEvent) throw AppError.badRequest('This event takes individual registrations; no team needed');
      this.assertOpen(event);
      await this.assertFreeForEvent(tx, event.id, userId, 'You are');
      try {
        return await tx.team.create({
          data: {
            teamName: input.teamName.trim(),
            teamCode: randomCode(8),
            leaderId: userId,
            eventId: event.id,
            members: { create: { userId, memberRole: 'LEADER' } },
          },
          include: TEAM_INCLUDE,
        });
      } catch (e) {
        if (isUniqueViolation(e, 'teamName')) throw AppError.conflict('A team with this name already exists for this event', 'TEAM_NAME_TAKEN');
        throw e;
      }
    });
  }

  async get(id: string, actor: Actor) {
    const team = await this.db.team.findUnique({ where: { id }, include: TEAM_INCLUDE });
    if (!team || (!team.members.some((m) => m.user.id === actor.id) && !can(actor.role, 'registrations:read'))) throw AppError.notFound('Team');
    return team;
  }

  async listMine(userId: string) {
    return this.db.team.findMany({ where: { members: { some: { userId } } }, include: TEAM_INCLUDE, orderBy: { createdAt: 'desc' } });
  }

  async addMember(teamId: string, leaderId: string, emailInput: string) {
    const email = normaliseEmail(emailInput);
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user || !user.isActive) throw AppError.unprocessable('No SWISF account uses this email. Ask them to sign up first, or share your team code.', 'USER_NOT_FOUND');
    return this.join(teamId, user.id, { leaderId });
  }

  async joinByCode(userId: string, teamCode: string) {
    const team = await this.db.team.findUnique({ where: { teamCode: teamCode.trim().toUpperCase() } });
    if (!team) throw AppError.notFound('Team');
    return this.join(team.id, userId, {});
  }

  async removeMember(teamId: string, memberId: string, actorId: string) {
    return this.db.$transaction(async (tx) => {
      const team = await lockTeam(tx, teamId);
      if (!team) throw AppError.notFound('Team');
      const member = team.members.find((m) => m.id === memberId);
      if (!member) throw AppError.notFound('Team member');
      const isLeader = team.leaderId === actorId;
      if (!isLeader && member.userId !== actorId) throw AppError.forbidden('Only the team leader can remove other members');
      if (member.memberRole === 'LEADER') throw AppError.conflict('The leader cannot leave the team. Delete the team instead (only before it is registered).');
      const registered = await tx.registration.findFirst({ where: { teamId, registrationStatus: { not: 'CANCELLED' } } });
      if (registered) {
        if (team.members.length - 1 < team.event.minTeamSize) throw AppError.conflict(`A registered team needs at least ${team.event.minTeamSize} members`, 'TEAM_SIZE');
        this.assertOpen(team.event);
      }
      await tx.teamMember.delete({ where: { id: memberId } });
      return tx.team.findUniqueOrThrow({ where: { id: teamId }, include: TEAM_INCLUDE });
    });
  }

  async remove(teamId: string, actorId: string) {
    const team = await this.db.team.findUnique({ where: { id: teamId }, include: { registrations: true } });
    if (!team) throw AppError.notFound('Team');
    if (team.leaderId !== actorId) throw AppError.forbidden('Only the team leader can delete the team');
    if (team.registrations.length) throw AppError.conflict('This team has registrations and cannot be deleted. Cancel the registration instead.');
    await this.db.team.delete({ where: { id: teamId } });
  }

  // ── helpers ──

  private async join(teamId: string, userId: string, opts: { leaderId?: string }) {
    return this.db.$transaction(async (tx) => {
      const team = await lockTeam(tx, teamId);
      if (!team) throw AppError.notFound('Team');
      if (opts.leaderId && team.leaderId !== opts.leaderId) throw AppError.forbidden('Only the team leader can add members');
      if (team.members.some((m) => m.userId === userId)) throw AppError.conflict('Already a member of this team', 'ALREADY_MEMBER');
      if (team.members.length >= team.event.maxTeamSize) throw AppError.conflict(`Teams for this event have at most ${team.event.maxTeamSize} members`, 'TEAM_FULL');
      this.assertOpen(team.event);
      await this.assertFreeForEvent(tx, team.eventId, userId, opts.leaderId ? 'This person is' : 'You are');
      await tx.teamMember.create({ data: { teamId, userId, memberRole: 'MEMBER' } });
      return tx.team.findUniqueOrThrow({ where: { id: teamId }, include: TEAM_INCLUDE });
    });
  }

  private assertOpen(event: { status: 'DRAFT' | 'PUBLISHED' | 'REGISTRATION_CLOSED' | 'COMPLETED' | 'ARCHIVED'; registrationStart: Date | null; registrationEnd: Date | null; startDate: Date }) {
    const a = availability({ ...event, startAt: event.startDate }, null, 0);
    if (!a.isOpen) throw AppError.conflict(CLOSED_MESSAGES[a.reason as Exclude<typeof a.reason, 'OPEN'>], `REGISTRATION_${a.reason}`);
  }

  /** A person can be in only one team per event and cannot also hold an individual registration. */
  private async assertFreeForEvent(tx: Tx, eventId: string, userId: string, who: string) {
    const inTeam = await tx.teamMember.findFirst({ where: { userId, team: { eventId } } });
    if (inTeam) throw AppError.conflict(`${who} already in a team for this event`, 'ALREADY_IN_TEAM');
    const registered = await tx.registration.findFirst({ where: { eventId, userId, registrationStatus: { not: 'CANCELLED' } } });
    if (registered) throw AppError.conflict(`${who} already registered for this event`, 'ALREADY_REGISTERED');
  }
}

async function lockTeam(tx: Tx, teamId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Team" WHERE id = ${teamId}::uuid FOR UPDATE`;
  if (!rows.length) return null;
  return tx.team.findUnique({ where: { id: teamId }, include: { members: true, event: true } });
}
