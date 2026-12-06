import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import type { AccountingReferenceType } from '@/lib/accounting-outbox';
import { requireSupabaseAdminEnv } from '@/lib/supabase-admin-env';

export type JournalEntryInput = {
  tenant_id: string;
  description: string;
  reference_type?: AccountingReferenceType;
  reference_id?: string;
  entry_date?: string;
  lines: {
    account_id: string;
    debit_amount: number;
    credit_amount: number;
    branch_id?: string;
    ktv_id?: string;
    cost_center_id?: string;
  }[];
};

type AdminClient = SupabaseClient<Database>;
type DbErrorLike = { message?: string } | null | undefined;

function withRollbackFailure(reason: string, rollbackFailures: string[]) {
  if (rollbackFailures.length === 0) return reason;
  return `${reason}; rollback failed: ${rollbackFailures.join('; ')}`;
}

function errorMessage(error: DbErrorLike, fallback: string) {
  return error?.message || fallback;
}

/**
 * Service-role typed Supabase client — bypasses RLS.
 * Use ONLY in trusted server-side code (accounting engine, webhooks, cron jobs).
 */
function getAdminClient(): AdminClient {
  const { url, adminKey } = requireSupabaseAdminEnv();
  return createClient<Database>(url, adminKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export class AccountingEngineService {
  /** Atomic owner contract; same source and changed payload is rejected by the DB. */
  static async postIdempotentJournalEntry(entry: {
    tenantId: string; sourceKey: string; description: string;
    referenceType: 'INTERIOR_PAYMENT' | 'INTERIOR_HANDOVER' | 'INTERIOR_RECLASSIFICATION';
    referenceId: string; entryDate: string; actorId: string;
    lines: Array<{ accountCode: string; debit: number; credit: number }>;
  }): Promise<string> {
    const client = getAdminClient() as unknown as {
      rpc(name: 'accounting_post_idempotent_journal', args: Record<string, unknown>): Promise<{ data: unknown; error: DbErrorLike }>;
    };
    const { data, error } = await client.rpc('accounting_post_idempotent_journal', {
      p_tenant_id: entry.tenantId, p_source_key: entry.sourceKey, p_description: entry.description,
      p_reference_type: entry.referenceType, p_reference_id: entry.referenceId,
      p_entry_date: entry.entryDate, p_actor_id: entry.actorId, p_lines: entry.lines,
    });
    if (error || typeof data !== 'string') throw new Error(errorMessage(error, 'ACCOUNTING_POST_FAILED'));
    return data;
  }

  static async postJournalEntry(entry: JournalEntryInput): Promise<string> {
    const supabase = getAdminClient();

    const totalDebit = entry.lines.reduce((sum, l) => sum + l.debit_amount, 0);
    const totalCredit = entry.lines.reduce((sum, l) => sum + l.credit_amount, 0);

    if (Math.abs(totalDebit - totalCredit) > 0.001) {
      throw new Error(`Unbalanced journal entry. Debit: ${totalDebit}, Credit: ${totalCredit}`);
    }
    if (totalDebit === 0) {
      throw new Error('Journal entry must have non-zero lines.');
    }

    const { data: header, error: headerError } = await supabase
      .from('journal_entries')
      .insert({
        tenant_id: entry.tenant_id,
        description: entry.description,
        reference_type: entry.reference_type ?? null,
        reference_id: entry.reference_id ?? null,
        entry_date: entry.entry_date ?? new Date().toISOString().slice(0, 10),
        status: 'DRAFT',
      })
      .select('id')
      .single();

    if (headerError || !header) {
      throw new Error(headerError?.message ?? 'Failed to create journal entry header');
    }

    const linesToInsert = entry.lines.map((line) => ({
      entry_id: header.id,
      account_id: line.account_id,
      debit_amount: line.debit_amount,
      credit_amount: line.credit_amount,
      branch_id: line.branch_id ?? null,
      ktv_id: line.ktv_id ?? null,
      cost_center_id: line.cost_center_id ?? null,
    }));

    const { error: linesError } = await supabase.from('journal_lines').insert(linesToInsert);

    if (linesError) {
      const rollbackFailures: string[] = [];
      const { error: headerRollbackError } = await supabase.from('journal_entries').delete().eq('id', header.id);
      if (headerRollbackError) {
        rollbackFailures.push(`journal entry ${header.id}: ${errorMessage(headerRollbackError, 'delete failed')}`);
      }
      throw new Error(withRollbackFailure(linesError.message, rollbackFailures));
    }

    const { error: postError } = await supabase
      .from('journal_entries')
      .update({ status: 'POSTED' })
      .eq('id', header.id);

    if (postError) {
      const rollbackFailures: string[] = [];
      const { error: linesRollbackError } = await supabase.from('journal_lines').delete().eq('entry_id', header.id);
      if (linesRollbackError) {
        rollbackFailures.push(`journal lines for ${header.id}: ${errorMessage(linesRollbackError, 'delete failed')}`);
      }

      const { error: headerRollbackError } = await supabase.from('journal_entries').delete().eq('id', header.id);
      if (headerRollbackError) {
        rollbackFailures.push(`journal entry ${header.id}: ${errorMessage(headerRollbackError, 'delete failed')}`);
      }

      throw new Error(withRollbackFailure(`Failed to post journal entry: ${postError.message}`, rollbackFailures));
    }

    return header.id;
  }

  static async closePeriod(periodId: string): Promise<void> {
    const supabase = getAdminClient();
    const { error } = await supabase.rpc('close_accounting_period', { p_period_id: periodId });
    if (error) {
      throw new Error(`Failed to close period: ${error.message}`);
    }
  }
}
