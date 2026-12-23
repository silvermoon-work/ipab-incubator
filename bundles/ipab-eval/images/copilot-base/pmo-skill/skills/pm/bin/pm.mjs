#!/usr/bin/env node
import {
  actionAddApprover,
  actionCleanupDraft,
  actionCommitContext,
  actionCreateWorkItem,
  actionEnableStage,
  actionListWorkItems,
  actionPrepareDraft,
  actionProposeStage,
  actionReadContext,
  actionReviewStage,
  actionShowWorkItem,
  actionUpdateWiki,
  runRoleCli,
} from "../../../lib/core.mjs";

const commands = {
  "prepare-draft": {
    summary:
      "Prepare a session draftDir with context/ and optional stage bundle (--work-item <id> [--stage requirements|acceptance] [--draft-dir <dir>])",
    run: ({ flags }) => actionPrepareDraft({ flags, actor: "pm" }),
  },
  "read-context": {
    summary:
      "Read current work-item context/pm.md and its CID (--work-item <id>)",
    run: ({ flags }) => actionReadContext({ flags, actor: "pm" }),
  },
  "commit-context": {
    summary:
      "CAS-commit context/draft.md into work-items/<id>/context/pm.md (--work-item <id> --from <draftDir> [--expected-cid <cid>] [--cleanup])",
    run: ({ flags }) => actionCommitContext({ flags, actor: "pm" }),
  },
  "cleanup-draft": {
    summary: "Remove a managed temporary draftDir (--from <draftDir>)",
    run: ({ flags }) => actionCleanupDraft({ flags }),
  },
  "propose-requirements": {
    summary:
      "Publish requirements bundle 01-requirements/ (--work-item <id> --from <draftDir> [--summary <text>])",
    run: ({ flags }) =>
      actionProposeStage({ flags, actor: "pm", stageId: "requirements" }),
  },
  "propose-acceptance": {
    summary:
      "Publish acceptance bundle 06-acceptance/ (--work-item <id> --from <draftDir> [--summary <text>])",
    run: ({ flags }) =>
      actionProposeStage({ flags, actor: "pm", stageId: "acceptance" }),
  },
  "approve-stage": {
    summary:
      "Approve an assigned stage (e.g. test-plan) (--work-item <id> --stage <stage> [--cid <cid>] [--comment <text>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "pm",
        approverRole: "pm",
        decision: "approved",
      }),
  },
  "reject-stage": {
    summary:
      "Reject an assigned stage with reason (--work-item <id> --stage <stage> --reason <text> [--cid <cid>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "pm",
        approverRole: "pm",
        decision: "rejected",
      }),
  },
  "file-bug": {
    summary:
      "File a bug work item (--title <text> [--parent <id>] [--related <id>] [--description <text>])",
    run: ({ flags }) =>
      actionCreateWorkItem({ flags, actor: "pm", forcedKind: "bug" }),
  },
  "enable-stage": {
    summary:
      "Monotonically re-enable skipped stage(s) (--work-item <id> --stage <s1,s2>)",
    run: ({ flags }) => actionEnableStage({ flags, actor: "pm" }),
  },
  "add-approver": {
    summary:
      "Monotonically add approver(s) to a stage (--work-item <id> --stage <stage> --approver <r1,r2>)",
    run: ({ flags }) => actionAddApprover({ flags, actor: "pm" }),
  },
  "update-wiki": {
    summary: "Record updated project wiki bundle CID ([--summary <text>])",
    run: ({ flags }) => actionUpdateWiki({ flags, actor: "pm" }),
  },
  "show-work-item": {
    summary:
      "Show detailed Consensus Tower state for a work item (--work-item <id>)",
    run: ({ flags }) => actionShowWorkItem({ flags }),
  },
  "list-work-items": {
    summary:
      "List work items ([--kind feature|task|bug] [--parent <id>] [--incomplete])",
    run: ({ flags }) => actionListWorkItems({ flags }),
  },
};

await runRoleCli({
  roleName: "pm",
  description:
    "Product Manager (requirements, test-plan review & acceptance guidance)",
  commands,
  argv: process.argv.slice(2),
});
