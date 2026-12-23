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
      "Prepare a session draftDir with context/ and optional tech-design bundle (--work-item <id> [--stage tech-design] [--context-only] [--draft-dir <dir>])",
    run: ({ flags }) =>
      actionPrepareDraft({
        flags,
        actor: "arch",
        defaultStageId: "tech-design",
      }),
  },
  "read-context": {
    summary:
      "Read current work-item context/arch.md and its CID (--work-item <id>)",
    run: ({ flags }) => actionReadContext({ flags, actor: "arch" }),
  },
  "commit-context": {
    summary:
      "CAS-commit context/draft.md into work-items/<id>/context/arch.md (--work-item <id> --from <draftDir> [--expected-cid <cid>] [--cleanup])",
    run: ({ flags }) => actionCommitContext({ flags, actor: "arch" }),
  },
  "cleanup-draft": {
    summary: "Remove a managed temporary draftDir (--from <draftDir>)",
    run: ({ flags }) => actionCleanupDraft({ flags }),
  },
  "propose-tech-design": {
    summary:
      "Publish technical design bundle 02-tech-design/ (--work-item <id> --from <draftDir> [--summary <text>])",
    run: ({ flags }) =>
      actionProposeStage({ flags, actor: "arch", stageId: "tech-design" }),
  },
  "approve-stage": {
    summary:
      "Approve an assigned stage (e.g. implementation) (--work-item <id> --stage <stage> [--cid <cid>] [--comment <text>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "arch",
        approverRole: "arch",
        decision: "approved",
      }),
  },
  "reject-stage": {
    summary:
      "Reject an assigned stage with reason (--work-item <id> --stage <stage> --reason <text> [--cid <cid>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "arch",
        approverRole: "arch",
        decision: "rejected",
      }),
  },
  "file-bug": {
    summary:
      "File a bug work item (--title <text> [--parent <id>] [--related <id>] [--description <text>])",
    run: ({ flags }) =>
      actionCreateWorkItem({ flags, actor: "arch", forcedKind: "bug" }),
  },
  "enable-stage": {
    summary:
      "Monotonically re-enable skipped stage(s) (--work-item <id> --stage <s1,s2>)",
    run: ({ flags }) => actionEnableStage({ flags, actor: "arch" }),
  },
  "add-approver": {
    summary:
      "Monotonically add approver(s) to a stage (--work-item <id> --stage <stage> --approver <r1,r2>)",
    run: ({ flags }) => actionAddApprover({ flags, actor: "arch" }),
  },
  "update-wiki": {
    summary: "Record updated project wiki bundle CID ([--summary <text>])",
    run: ({ flags }) => actionUpdateWiki({ flags, actor: "arch" }),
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
  roleName: "arch",
  description:
    "Architect (technical research, architecture design & code/design reviews)",
  commands,
  argv: process.argv.slice(2),
});
