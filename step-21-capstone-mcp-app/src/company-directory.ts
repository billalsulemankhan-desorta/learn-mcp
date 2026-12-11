/**
 * The small part of Better Auth's database adapter this server uses.
 *
 * Better Auth's organization endpoints expect a browser session cookie, not
 * the connector's OAuth token, so the company tools write through the adapter
 * themselves - after checking the caller's admin role from the tenant context.
 */
export interface AuthAdapter {
  create<T>(input: { model: string; data: Record<string, unknown> }): Promise<T>;
  findOne<T>(input: {
    model: string;
    where: { field: string; value: unknown }[];
  }): Promise<T | null>;
  findMany<T>(input: {
    model: string;
    where?: { field: string; value: unknown }[];
    limit?: number;
  }): Promise<T[]>;
  update(input: {
    model: string;
    where: { field: string; value: unknown }[];
    update: Record<string, unknown>;
  }): Promise<unknown>;
  delete(input: { model: string; where: { field: string; value: unknown }[] }): Promise<void>;
}

export interface CompanySummary {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface Membership {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
}

export interface Invitation {
  id: string;
  organizationId: string;
  email: string;
  role: string;
  status: string;
  expiresAt: Date | string;
  createdAt: Date | string;
  inviterId: string;
}

export interface DirectoryUser {
  id: string;
  name: string;
  email: string;
}

/** The company data the tools may read or change, backed by the auth adapter. */
export interface CompanyDirectory {
  listCompanies(userId: string): Promise<CompanySummary[]>;
  findUserByEmail(email: string): Promise<DirectoryUser | null>;
  findMember(organizationId: string, userId: string): Promise<Membership | null>;
  listAdmins(organizationId: string): Promise<Membership[]>;
  createInvitation(input: {
    organizationId: string;
    email: string;
    role: string;
    inviterId: string;
  }): Promise<Invitation>;
  findInvitation(id: string): Promise<Invitation | null>;
  acceptInvitation(invitation: Invitation, userId: string): Promise<void>;
  removeMember(organizationId: string, userId: string): Promise<void>;
}

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function createCompanyDirectory(adapter: AuthAdapter): CompanyDirectory {
  return {
    async listCompanies(userId) {
      const memberships = await adapter.findMany<Membership>({
        model: "member",
        where: [{ field: "userId", value: userId }],
      });
      const companies: CompanySummary[] = [];
      for (const membership of memberships) {
        const org = await adapter.findOne<{ id: string; name: string; slug: string }>({
          model: "organization",
          where: [{ field: "id", value: membership.organizationId }],
        });
        if (org) {
          companies.push({ id: org.id, name: org.name, slug: org.slug, role: membership.role });
        }
      }
      return companies;
    },

    findUserByEmail(email) {
      return adapter.findOne<DirectoryUser>({
        model: "user",
        where: [{ field: "email", value: email.toLowerCase() }],
      });
    },

    findMember(organizationId, userId) {
      return adapter.findOne<Membership>({
        model: "member",
        where: [
          { field: "organizationId", value: organizationId },
          { field: "userId", value: userId },
        ],
      });
    },

    async listAdmins(organizationId) {
      const members = await adapter.findMany<Membership>({
        model: "member",
        where: [{ field: "organizationId", value: organizationId }],
      });
      return members.filter((member) => member.role === "owner" || member.role === "admin");
    },

    createInvitation({ organizationId, email, role, inviterId }) {
      const now = new Date();
      return adapter.create<Invitation>({
        model: "invitation",
        data: {
          id: crypto.randomUUID(),
          organizationId,
          email: email.toLowerCase(),
          role,
          status: "pending",
          expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
          createdAt: now,
          inviterId,
        },
      });
    },

    findInvitation(id) {
      return adapter.findOne<Invitation>({
        model: "invitation",
        where: [{ field: "id", value: id }],
      });
    },

    async acceptInvitation(invitation, userId) {
      await adapter.update({
        model: "invitation",
        where: [{ field: "id", value: invitation.id }],
        update: { status: "accepted" },
      });
      await adapter.create({
        model: "member",
        data: {
          id: crypto.randomUUID(),
          organizationId: invitation.organizationId,
          userId,
          role: invitation.role,
          createdAt: new Date(),
        },
      });
    },

    removeMember(organizationId, userId) {
      return adapter.delete({
        model: "member",
        where: [
          { field: "organizationId", value: organizationId },
          { field: "userId", value: userId },
        ],
      });
    },
  };
}
