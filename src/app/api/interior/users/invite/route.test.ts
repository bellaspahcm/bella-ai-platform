import { POST } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { createClient as createSupabaseAdminClient } from '@supabase/supabase-js';
import { requireSupabaseAdminEnv } from '@/lib/supabase-admin-env';

jest.mock('@/products/bella-interior/lib/server-context', () => ({
  resolveInteriorContext: jest.fn(),
}));

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(),
}));

jest.mock('@/lib/supabase-admin-env', () => ({
  requireSupabaseAdminEnv: jest.fn(),
}));

describe('POST /api/interior/users/invite pre-check guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (requireSupabaseAdminEnv as jest.Mock).mockReturnValue({
      url: 'https://example.supabase.co',
      adminKey: 'test-admin-key',
    });
  });

  it('denies non-delegated roles BEFORE calling auth.admin.inviteUserByEmail', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [{ allowed: false, reason: 'ROLE_NOT_DELEGATED' }],
      error: null,
    });
    (resolveInteriorContext as jest.Mock).mockResolvedValue({
      ok: true,
      supabase: { rpc },
      tenantId: '11111111-1111-4111-8111-111111111111',
      actor: { id: '22222222-2222-4222-8222-222222222222' },
    });

    const response = await POST(
      new Request('https://bella.example/api/interior/users/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'newuser@example.com',
          full_name: 'New User',
          role_key: 'OWNER',
          scope_type: 'TENANT',
          scope_id: null,
        }),
      })
    );

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: 'INTERIOR_INVITATION_ASSIGNMENT_FAILED',
      reason: 'ROLE_NOT_DELEGATED',
    });
    expect(rpc).toHaveBeenCalledWith('interior_can_invite_user', {
      p_role_key: 'OWNER',
      p_scope_type: 'TENANT',
      p_scope_id: null,
    });
    expect(createSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it('returns 422 for INVALID_SCOPE before dispatching invitation email', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [{ allowed: false, reason: 'INVALID_SCOPE' }],
      error: null,
    });
    (resolveInteriorContext as jest.Mock).mockResolvedValue({
      ok: true,
      supabase: { rpc },
      tenantId: '11111111-1111-4111-8111-111111111111',
      actor: { id: '22222222-2222-4222-8222-222222222222' },
    });

    const response = await POST(
      new Request('https://bella.example/api/interior/users/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'pm@example.com',
          full_name: 'Project Manager',
          role_key: 'PM',
          scope_type: 'PROJECT',
          scope_id: '33333333-3333-4333-8333-333333333333',
        }),
      })
    );

    expect(response.status).toBe(422);
    expect(createSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it('proceeds to inviteUserByEmail and registers user when pre-check allows', async () => {
    const inviteUserByEmail = jest.fn().mockResolvedValue({
      data: { user: { id: '44444444-4444-4444-8444-444444444444' } },
      error: null,
    });
    const deleteUser = jest.fn();
    (createSupabaseAdminClient as jest.Mock).mockReturnValue({
      auth: { admin: { inviteUserByEmail, deleteUser } },
    });

    const rpc = jest
      .fn()
      .mockResolvedValueOnce({ data: [{ allowed: true, reason: 'ALLOWED' }], error: null })
      .mockResolvedValueOnce({ data: [{ status: 'COMMITTED', reason: 'INVITED_AND_ASSIGNED' }], error: null });

    (resolveInteriorContext as jest.Mock).mockResolvedValue({
      ok: true,
      supabase: { rpc },
      tenantId: '11111111-1111-4111-8111-111111111111',
      actor: { id: '22222222-2222-4222-8222-222222222222' },
    });

    const response = await POST(
      new Request('https://bella.example/api/interior/users/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'designer@example.com',
          full_name: 'Interior Designer',
          role_key: 'DESIGNER',
          scope_type: 'TENANT',
          scope_id: null,
        }),
      })
    );

    expect(response.status).toBe(201);
    expect(inviteUserByEmail).toHaveBeenCalledTimes(1);
    expect(deleteUser).not.toHaveBeenCalled();
  });
});
