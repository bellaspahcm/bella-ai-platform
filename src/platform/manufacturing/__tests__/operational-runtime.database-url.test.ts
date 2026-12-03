import { getManufacturingDatabaseUrl } from '../operational-runtime';

describe('getManufacturingDatabaseUrl', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalE2eUrl = process.env.E2E_SUPABASE_DB_URL;
  const originalSupabaseDbUrl = process.env.SUPABASE_DB_URL;
  const originalSupabaseDatabaseUrl = process.env.SUPABASE_DATABASE_URL;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    restoreEnvironmentValue('NODE_ENV', originalNodeEnv);
    restoreEnvironmentValue('E2E_SUPABASE_DB_URL', originalE2eUrl);
    restoreEnvironmentValue('SUPABASE_DB_URL', originalSupabaseDbUrl);
    restoreEnvironmentValue('SUPABASE_DATABASE_URL', originalSupabaseDatabaseUrl);
    restoreEnvironmentValue('DATABASE_URL', originalDatabaseUrl);
  });

  it('never falls back to the E2E database outside test mode', () => {
    process.env.NODE_ENV = 'production';
    process.env.E2E_SUPABASE_DB_URL = 'postgres://e2e.example/db';
    delete process.env.SUPABASE_DB_URL;
    delete process.env.SUPABASE_DATABASE_URL;
    delete process.env.DATABASE_URL;

    expect(getManufacturingDatabaseUrl()).toBeNull();
  });

  it('prefers the application database even when an E2E URL is configured', () => {
    process.env.NODE_ENV = 'production';
    process.env.E2E_SUPABASE_DB_URL = 'postgres://e2e.example/db';
    process.env.SUPABASE_DB_URL = 'postgres://production.example/db';

    expect(getManufacturingDatabaseUrl()).toBe('postgres://production.example/db');
  });

  it('prefers the E2E database in test mode even if an app URL is configured', () => {
    process.env.NODE_ENV = 'test';
    process.env.E2E_SUPABASE_DB_URL = 'postgres://e2e.example/db';
    process.env.SUPABASE_DB_URL = 'postgres://production.example/db';
    delete process.env.SUPABASE_DATABASE_URL;
    delete process.env.DATABASE_URL;

    expect(getManufacturingDatabaseUrl()).toBe('postgres://e2e.example/db');
  });
});

function restoreEnvironmentValue(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
