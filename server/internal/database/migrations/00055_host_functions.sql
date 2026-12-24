-- +goose Up

-- The host functions that a project declares (PRD FR-EXPR-05, plan item 134):
-- the project's settings hold their declarations, which package project
-- writes, and a saved play state the values that play mode answered their
-- calls with.

-- The value that play mode gave for each host function's call when it saved
-- the state, by the function's name, which the project declares it by, or {}
-- for a state saved before the project declared any, as every play state that
-- there is was. A value is a JSON boolean, number, or string, which a load of
-- the state reads by the type that the function then returns.
ALTER TABLE play_state ADD COLUMN stubs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(stubs) = 'object');
-- The view of a table shows the columns that the table had when the view was
-- made.
CREATE OR REPLACE VIEW live_play_state WITH (security_invoker = true) AS
	SELECT p.* FROM play_state p WHERE p.deleted_at IS NULL;

-- An expression that calls a function that is not a built-in has the key ()
-- among its keys, whether or not the project declares the function, by which
-- a change of the project's functions finds the expressions to compile again
-- (package expression, callKey). Those that there are do not compile for it,
-- as unknown_function: one whose error is another one is compiled again, and
-- so has the key, before its call can be its error, or its call be of a
-- function that is declared.
INSERT INTO expression_name (workspace_id, project_id, expression_id, board_id, key)
SELECT e.workspace_id, e.project_id, e.id, e.board_id, '()' FROM expression e
WHERE e.error->>'code' = 'unknown_function';
UPDATE expression SET keys = array_prepend('()', keys) WHERE error->>'code' = 'unknown_function';
