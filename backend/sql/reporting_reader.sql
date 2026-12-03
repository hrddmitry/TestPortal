-- Выполняет администратор базы после миграции 3c6b284da7e1.
BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'testportal_report_reader') THEN
        CREATE ROLE testportal_report_reader NOLOGIN;
    END IF;
END;
$$;

GRANT USAGE ON SCHEMA reporting TO testportal_report_reader;
GRANT SELECT ON reporting.users, reporting.wallet_currencies,
    reporting.wallet_balances, reporting.wallet_transactions TO testportal_report_reader;

COMMIT;
