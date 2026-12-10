package identity

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type reportContext struct {
	ID, Target   uuid.UUID
	Kind, Status string
}

func loadReport(ctx context.Context, tx pgx.Tx, id uuid.UUID, lock bool) (reportContext, error) {
	report := reportContext{ID: id}
	sql := "SELECT " + reportKind + "," + reportTarget + ",r.status FROM reports r WHERE r.id=$1"
	if lock {
		sql += " FOR UPDATE OF r"
	}
	err := tx.QueryRow(ctx, sql, id).Scan(&report.Kind, &report.Target, &report.Status)
	return report, err
}

func targetState(ctx context.Context, tx pgx.Tx, r reportContext, lock bool) (string, error) {
	var value string
	table := targetTables[r.Kind]
	if table == "" {
		return "", pgx.ErrNoRows
	}
	expr := "CASE WHEN moderation_hidden_at IS NOT NULL THEN 'hidden' ELSE 'visible' END"
	switch r.Kind {
	case "user":
		expr = "status"
	case "post", "comment", "story":
		expr = "CASE WHEN deleted_at IS NOT NULL THEN 'deleted' WHEN moderation_hidden_at IS NOT NULL THEN 'hidden' ELSE 'visible' END"
	case "group", "page":
		expr = "CASE WHEN archived_at IS NOT NULL THEN 'archived' WHEN moderation_hidden_at IS NOT NULL THEN 'hidden' ELSE 'visible' END"
	}
	sql := "SELECT " + expr + " FROM " + table + " WHERE id=$1"
	if lock {
		sql += " FOR UPDATE"
	}
	err := tx.QueryRow(ctx, sql, r.Target).Scan(&value)
	return value, err
}

func maySuspend(ctx context.Context, tx pgx.Tx, viewer, target uuid.UUID) (bool, error) {
	if viewer == target {
		return false, nil
	}
	var ok bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users target WHERE target.id=$1 AND target.status='active' AND (
		target.role<>'admin' OR EXISTS(SELECT 1 FROM users alternative WHERE alternative.role='admin' AND alternative.status='active' AND alternative.id<>target.id)
	))`, target).Scan(&ok)
	return ok, err
}

func canRestore(ctx context.Context, tx pgx.Tx, r reportContext, state string) (bool, error) {
	if r.Status != "resolved" || (state != "hidden" && state != "suspended") {
		return false, nil
	}
	want := "hide"
	if r.Kind == "user" {
		want = "suspend"
	}
	var yes bool
	err := tx.QueryRow(ctx, `SELECT coalesce((SELECT m.report_id=$3 AND m.action=$4
		FROM moderation_actions m JOIN reports r ON r.id=m.report_id
		WHERE `+reportKind+"=$1 AND "+reportTarget+`=$2 AND m.action IN ('hide','suspend','restore')
		ORDER BY m.action_seq DESC LIMIT 1),false)`, r.Kind, r.Target, r.ID, want).Scan(&yes)
	return yes, err
}

func allowedModeration(ctx context.Context, tx pgx.Tx, viewer uuid.UUID, r reportContext, state string) ([]string, error) {
	actions := make([]string, 0, 4)
	if r.Status == "open" {
		actions = append(actions, "dismiss", "resolve")
		if r.Kind != "user" && state == "visible" {
			actions = append(actions, "hide")
		}
		if r.Kind == "user" && state == "active" {
			ok, err := maySuspend(ctx, tx, viewer, r.Target)
			if err != nil {
				return nil, err
			}
			if ok {
				actions = append(actions, "suspend")
			}
		}
	} else {
		ok, err := canRestore(ctx, tx, r, state)
		if err != nil {
			return nil, err
		}
		if ok {
			actions = append(actions, "restore")
		}
	}
	return actions, nil
}

func adminDetail(ctx context.Context, tx pgx.Tx, viewer uuid.UUID, r reportContext) (json.RawMessage, error) {
	state, err := targetState(ctx, tx, r, false)
	if err != nil {
		return nil, err
	}
	actions, err := allowedModeration(ctx, tx, viewer, r, state)
	if err != nil {
		return nil, err
	}
	var body json.RawMessage
	err = tx.QueryRow(ctx, `SELECT `+reportJSON+`||jsonb_build_object(
		'reporter',jsonb_build_object('id',u.id,'username',u.username,'displayName',u.display_name),
		'targetSnapshot',CASE WHEN `+activeEvidence+` THEN r.target_snapshot ELSE NULL END,
		'targetState',$2::text,'allowedActions',to_jsonb($3::text[]),
		'evidenceMedia',CASE WHEN `+activeEvidence+` THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
			'id',a.id,'purpose',a.purpose,'mimeType',a.mime_type,'bytes',a.bytes,'width',a.width,'height',a.height,
			'url','/api/v1/admin/reports/'||r.id::text||'/media/'||a.id::text) ORDER BY a.id)
			FROM report_media hold JOIN media_assets a ON a.id=hold.media_id WHERE hold.report_id=r.id AND a.deleted_at IS NULL),'[]'::jsonb)
			ELSE '[]'::jsonb END,
		'audit',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'reportId',m.report_id,'adminId',m.admin_id,
			'action',m.action,'reason',m.reason,'createdAt',m.created_at,'actionSeq',m.action_seq::text) ORDER BY m.action_seq)
			FROM moderation_actions m WHERE m.report_id=r.id),'[]'::jsonb)
	) FROM reports r JOIN users u ON u.id=r.reporter_id WHERE r.id=$1`, r.ID, state, actions).Scan(&body)
	return body, err
}

func (a accounts) getAdminReport(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	if !requireAdmin(w, r, tx, viewer) {
		return
	}
	report, err := loadReport(ctx, tx, id, false)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	respondAdmin(w, ctx, tx, viewer, report)
}

func respondAdmin(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer uuid.UUID, report reportContext) {
	body, err := adminDetail(ctx, tx, viewer, report)
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, body)
}

func (a accounts) moderate(w http.ResponseWriter, r *http.Request, restore bool) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok || !a.checkCSRF(w, r) {
		return
	}
	var input struct {
		Action string `json:"action"`
		Reason string `json:"reason"`
	}
	if !decodeBody(w, r, &input) {
		return
	}
	if restore {
		if input.Action != "" {
			writeError(w, 422, "VALIDATION_ERROR", "Yêu cầu khôi phục không hợp lệ")
			return
		}
		input.Action = "restore"
	}
	input.Reason = strings.TrimSpace(input.Reason)
	if input.Reason == "" || utf8.RuneCountInString(input.Reason) > 1000 ||
		(!restore && input.Action != "dismiss" && input.Action != "resolve" && input.Action != "hide" && input.Action != "suspend") {
		writeError(w, 422, "VALIDATION_ERROR", "Quyết định không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	if !requireAdmin(w, r, tx, viewer) {
		return
	}
	report, err := loadReport(ctx, tx, id, false)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	state, err := targetState(ctx, tx, report, true)
	if err != nil {
		unavailable(w)
		return
	}
	report, err = loadReport(ctx, tx, id, true)
	if err != nil {
		unavailable(w)
		return
	}
	actions, err := allowedModeration(ctx, tx, viewer, report, state)
	if err != nil {
		unavailable(w)
		return
	}
	allowed := false
	for _, value := range actions {
		allowed = allowed || value == input.Action
	}
	if !allowed {
		conflictAction(w)
		return
	}
	switch input.Action {
	case "hide":
		_, err = tx.Exec(ctx, "UPDATE "+targetTables[report.Kind]+" SET moderation_hidden_at=now() WHERE id=$1", report.Target)
	case "suspend":
		_, err = tx.Exec(ctx, "UPDATE users SET status='suspended',updated_at=now() WHERE id=$1", report.Target)
		if err == nil {
			_, err = tx.Exec(ctx, "UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", report.Target)
		}
	case "restore":
		if report.Kind == "user" {
			_, err = tx.Exec(ctx, "UPDATE users SET status='active',updated_at=now() WHERE id=$1", report.Target)
		} else {
			_, err = tx.Exec(ctx, "UPDATE "+targetTables[report.Kind]+" SET moderation_hidden_at=NULL WHERE id=$1", report.Target)
		}
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !restore {
		report.Status = "resolved"
		if input.Action == "dismiss" {
			report.Status = "dismissed"
		}
		if _, err = tx.Exec(ctx, "UPDATE reports SET status=$2,closed_at=now() WHERE id=$1", id, report.Status); err != nil {
			unavailable(w)
			return
		}
	}
	if _, err = tx.Exec(ctx, "INSERT INTO moderation_actions(report_id,admin_id,action,reason) VALUES($1,$2,$3,$4)", id, viewer, input.Action, input.Reason); err != nil {
		unavailable(w)
		return
	}
	respondAdmin(w, ctx, tx, viewer, report)
}
