#!/usr/bin/env node
import {
  actionActivateWorkItem,
  actionAddDirective,
  actionConfigureTower,
  actionCreateWorkItem,
  actionDeactivateWorkItem,
  actionInitProject,
  actionListRoleModels,
  actionListWorkItems,
  actionNextAction,
  actionPauseRunner,
  actionResumeRunner,
  actionReviewStage,
  actionSetRoleModel,
  actionSetStageApprovers,
  actionSetWorkItemRepo,
  actionShowStatus,
  actionShowWorkItem,
  actionUpdateWiki,
  actionWaitEvent,
  runRoleCli,
} from "../lib/core.mjs";

const commands = {
  "init-project": {
    summary:
      "Initialize a new project IPAB ledger (--goal <text> [--project <slug>] [--ledger <path>])",
    run: ({ flags }) => actionInitProject({ flags, actor: "pmo" }),
  },
  "set-role-model": {
    summary:
      "Record a subagent role's model selection (--role pm|arch|dev|qa --model <id> [--reason <text>])",
    run: ({ flags }) => actionSetRoleModel({ flags, actor: "pmo" }),
  },
  "list-role-models": {
    summary: "Show effective model selections for all subagent roles",
    run: ({ flags }) => actionListRoleModels({ flags }),
  },
  "create-work-item": {
    summary:
      "Create a work item in backlog by default (--title <text> [--kind feature|task|bug] [--parent <id>] [--repo <path>] [--skip <stages>] [--activate] [--depends-on <ids>])",
    run: ({ flags }) => actionCreateWorkItem({ flags, actor: "pmo" }),
  },
  "set-work-item-repo": {
    summary:
      "Set or clear a work item's target repository path (--work-item <id> (--repo <path> | --clear))",
    run: ({ flags }) => actionSetWorkItemRepo({ flags, actor: "pmo" }),
  },
  "activate-work-item": {
    summary:
      "Move a backlog work item into the active DAG (--work-item <id> [--depends-on <id1,id2>])",
    run: ({ flags }) => actionActivateWorkItem({ flags, actor: "pmo" }),
  },
  "deactivate-work-item": {
    summary:
      "Return an active work item (and all transitive dependents) to backlog (--work-item <id> [--reason <text>])",
    run: ({ flags }) => actionDeactivateWorkItem({ flags, actor: "pmo" }),
  },
  "file-bug": {
    summary:
      "File a bug work item (--title <text> [--parent <id>] [--related <id>] [--repo <path>] [--description <text>])",
    run: ({ flags }) =>
      actionCreateWorkItem({ flags, actor: "pmo", forcedKind: "bug" }),
  },
  "configure-tower": {
    summary:
      "Skip or enable stages on a work item (--work-item <id> [--skip <stages>] [--enable <stages>])",
    run: ({ flags }) => actionConfigureTower({ flags, actor: "pmo" }),
  },
  "set-stage-approvers": {
    summary:
      "Set 0..N approvers for a stage (--work-item <id> --stage <stage> --approvers <r1,r2> | --none)",
    run: ({ flags }) => actionSetStageApprovers({ flags, actor: "pmo" }),
  },
  "approve-stage": {
    summary:
      "Approve a stage on behalf of the user (--work-item <id> --stage <stage> [--cid <cid>] [--comment <text>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "pmo",
        approverRole: "user",
        decision: "approved",
      }),
  },
  "reject-stage": {
    summary:
      "Reject a stage on behalf of the user (--work-item <id> --stage <stage> --reason <text> [--cid <cid>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "pmo",
        approverRole: "user",
        decision: "rejected",
      }),
  },
  "update-wiki": {
    summary: "Record updated project wiki bundle CID (--summary <text>)",
    run: ({ flags }) => actionUpdateWiki({ flags, actor: "pmo" }),
  },
  "show-status": {
    summary: "Show overall project status, role models, and work item progress",
    run: ({ flags }) => actionShowStatus({ flags }),
  },
  "list-work-items": {
    summary:
      "List work items ([--kind feature|task|bug] [--parent <id>] [--incomplete])",
    run: ({ flags }) => actionListWorkItems({ flags }),
  },
  "show-work-item": {
    summary:
      "Show detailed Consensus Tower state for a work item (--work-item <id>)",
    run: ({ flags }) => actionShowWorkItem({ flags }),
  },
  "add-directive": {
    summary:
      "Post a steering directive for a role (--text <text> [--work-item <id>] [--role all|pm|arch|dev|qa])",
    run: ({ flags }) => actionAddDirective({ flags, actor: "pmo" }),
  },
  "pause-runner": {
    summary: "Pause the deterministic Runner loop ([--reason <text>])",
    run: ({ flags }) => actionPauseRunner({ flags, actor: "pmo" }),
  },
  "resume-runner": {
    summary: "Resume the deterministic Runner loop ([--reason <text>])",
    run: ({ flags }) => actionResumeRunner({ flags, actor: "pmo" }),
  },
  "next-action": {
    summary:
      "Deterministically compute the next dispatch/need-user/paused/escalate/done action ([--max-rejections <n>])",
    run: ({ flags }) => actionNextAction({ flags }),
  },
  "wait-event": {
    summary:
      "Block like OS select() until a matching ledger event occurs ([--after-seq <n>] [--filter <csv>] [--timeout <sec>])",
    run: ({ flags }) => actionWaitEvent({ flags }),
  },
};

await runRoleCli({
  roleName: "pmo",
  description:
    "Project Management Office (governance, orchestration & user proxy)",
  commands,
  argv: process.argv.slice(2),
});
