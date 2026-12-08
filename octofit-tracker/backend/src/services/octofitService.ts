import { Activity, Team, User, Workout } from '../models/index.js';
import mongoose from 'mongoose';

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function requireObjectId(value: unknown, field: string) {
  if (typeof value !== 'string' || !mongoose.Types.ObjectId.isValid(value)) {
    throw httpError(`Invalid ${field}`, 400);
  }
  return new mongoose.Types.ObjectId(value);
}

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(input: unknown) {
  if (!isRecord(input)) throw httpError('Invalid activity', 400);

  const userId = requireObjectId(input.userId, 'userId');
  const teamId = requireObjectId(input.teamId, 'teamId');
  if (typeof input.type !== 'string' || !input.type.trim()) {
    throw httpError('Activity type is required', 400);
  }
  if (typeof input.minutes !== 'number' || !Number.isFinite(input.minutes) || input.minutes < 1) {
    throw httpError('Minutes must be a positive number', 400);
  }

  const [user, team] = await Promise.all([
    User.findById(userId).lean(),
    Team.findById(teamId).lean(),
  ]);
  if (!user) throw httpError('User not found', 404);
  if (!team) throw httpError('Team not found', 404);

  return Activity.create({
    user: userId,
    team: teamId,
    type: input.type.trim(),
    minutes: input.minutes,
    points: input.minutes,
    occurredAt: new Date(),
  });
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(input: unknown) {
  if (!isRecord(input) || typeof input.name !== 'string' || !input.name.trim()) {
    throw httpError('Team name is required', 400);
  }
  if (typeof input.mascot !== 'string' || !input.mascot.trim()) {
    throw httpError('Team mascot is required', 400);
  }

  const rawMembers = Array.isArray(input.members) ? input.members : [];
  const memberIds = rawMembers.map((member) => requireObjectId(member, 'member'));
  if (memberIds.length > 0) {
    const count = await User.countDocuments({ _id: { $in: memberIds } });
    if (count !== memberIds.length) throw httpError('One or more team members were not found', 404);
  }

  return Team.create({
    name: input.name.trim(),
    mascot: input.mascot.trim(),
    members: memberIds,
  });
}

export async function getLeaderboard() {
  const [teams, totals] = await Promise.all([
    Team.find().lean(),
    Activity.aggregate<{ _id: mongoose.Types.ObjectId; totalPoints: number }>([
      { $group: { _id: '$team', totalPoints: { $sum: '$points' } } },
    ]),
  ]);
  const totalsByTeam = new Map(totals.map((total) => [total._id.toString(), total.totalPoints]));

  return teams
    .map((team) => ({
      teamName: team.name,
      totalPoints: totalsByTeam.get(team._id.toString()) ?? 0,
    }))
    .sort((left, right) => right.totalPoints - left.totalPoints || left.teamName.localeCompare(right.teamName))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export async function suggestWorkouts(userEmail: string) {
  const user = await User.findOne({ email: userEmail }).lean();
  if (!user) throw httpError('User not found', 404);

  const recentActivity = await Activity.find({ user: user._id }).sort({ occurredAt: -1 }).limit(1).lean();
  const activityType = recentActivity[0]?.type?.toLowerCase();
  const goal = user.fitnessGoal.toLowerCase();

  const activityFocus: Record<string, string> = {
    run: 'endurance',
    cycle: 'endurance',
    swim: 'endurance',
    walk: 'mobility',
    strength: 'strength',
    yoga: 'mobility',
  };
  const desiredFocus = activityFocus[activityType ?? ''] ?? goal;
  const workouts = await Workout.find().lean();

  return workouts
    .map((workout) => ({ ...workout, focusMatch: workout.focus.toLowerCase() === desiredFocus }))
    .sort((left, right) => Number(right.focusMatch) - Number(left.focusMatch))
    .map(({ focusMatch, ...workout }) => ({
      ...workout,
      reason: focusMatch
        ? `Recommended for ${activityType ? `your recent ${activityType} activity and ` : ''}${goal} fitness goal`
        : `Supports your ${goal} fitness goal`,
    }));
}

export { User };
