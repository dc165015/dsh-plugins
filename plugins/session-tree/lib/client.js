window.__ModuleLoader__.load({
  id: "@dc165015/dsh-session-groups",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    /**
     * dsh-session-tree, browser half.
     *
     * DSH's sidebar renders Workspaces and their Sessions. This plugin adds a
     * user-defined folder tree *inside* each Workspace without touching the
     * official React tree: group headers are ordinary DOM nodes inserted into
     * the Workspace section, and session rows are ordered with CSS `order`.
     * Group membership is metadata (a host JSON file, cached in localStorage)
     * and never changes a Session's cwd, log, archive state, or Workspace.
     *
     * The integration surface is deliberately attribute-based:
     *   [data-row-key="workspace:<id>"]  Workspace header
     *   [data-row-key="session:<id>"]    Session row (direct child of section)
     *   [data-row-key="overflow:<id>"]   the "show more" row
     * Those attributes are part of the official DOM contract (the React row
     * keys); hashed CSS-module class names are not used.
     */

    const MARK = "dsh-session-tree";
    const DEBUG = false;
    const STORAGE_KEY = "dsh-session-tree.state.v1";
    const HOST_CHANNEL = "/session-tree";
    const BROADCAST_NAME = "dsh-session-tree";
    const COPY_SHORTCUT_ID = "session-tree.copySessionId";
    const COPY_HINT_ATTR = "data-dsh-st-menu-shortcut";
    const COPY_BOUND_ATTR = "data-dsh-st-shortcut-bound";
    const HOST_POLL_INTERVAL = 2500;
    const HOST_MIGRATED_KEY = "dsh-session-tree.host-migrated.v1";
    const GROUP_MIME = "application/x-dsh-session-tree-group";
    const UNGROUPED = "__ungrouped__";
    const INDENT_BASE = 12;
    const INDENT_STEP = 14;
    const OVERFLOW_ORDER = 900001;
    const EXPAND_ATTEMPT_LIMIT = 10;
    const HISTORY_LIMIT = 50;
    const TOAST_LIMIT = 3;
    const PENDING_RENAME_LABEL = "new-group";
    const SESSION_MIME = "application/x-dsh-session-tree-session";
    const GROUP_COLORS = ["blue", "green", "orange", "purple", "red", "teal", "pink", "gray"];
    const GROUP_ICONS = ["folder", "star", "bug", "book", "bulb", "flask"];
    const AUTO_EXPAND_MODES = ["always", "never", "groupedOnly"];
    const LONG_PRESS_MS = 500;
    const MOVE_MENU_FLAT_LIMIT = 12;

    const ICONS = {
      chevron:
        '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
      folder:
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 4.6c0-.7.5-1.2 1.2-1.2h2.1l1.2 1.4h4.9c.7 0 1.2.5 1.2 1.2v6.2c0 .7-.5 1.2-1.2 1.2H3.4c-.7 0-1.2-.5-1.2-1.2V4.6Z"/></svg>',
      plus:
        '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>',
      pencil:
        '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13l.9-3.1 6.7-6.7 2.2 2.2-6.7 6.7L3 13Z"/><path d="M9.8 4l2.2 2.2"/></svg>',
      trash:
        '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 4.5h9M6.2 4.5V3h3.6v1.5M5 4.5l.5 8h5l.5-8"/></svg>',
      star:
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="M8 2.4l1.7 3.5 3.8.5-2.8 2.7.7 3.8L8 11l-3.4 1.9.7-3.8L2.5 6.4l3.8-.5L8 2.4Z"/></svg>',
      bug:
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"><path d="M5.4 5.4a2.6 2.6 0 0 1 5.2 0"/><rect x="4.4" y="5.4" width="7.2" height="6.8" rx="2.2"/><path d="M2.8 8h1.6M11.6 8h1.6M3.4 11h1M11.6 11h1"/></svg>',
      book:
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="M3 3.4h4.1c.6 0 1 .4 1 1v8.2c0-.6-.4-1-1-1H3V3.4Z"/><path d="M13 3.4H8.9c-.6 0-1 .4-1 1v8.2c0-.6.4-1 1-1H13V3.4Z"/></svg>',
      bulb:
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2a3.6 3.6 0 0 0-2 6.6V12h4V8.8a3.6 3.6 0 0 0-2-6.6Z"/><path d="M6.4 12.4h3.2M6.9 14h2.2"/></svg>',
      flask:
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.4 2.5h3.2M7 2.5v3.2L4.4 12c-.3.6.1 1.3.8 1.3h5.6c.7 0 1.1-.7.8-1.3L9 5.7V2.5"/></svg>',
    };

    const STRINGS = {
      zh: {
        newGroup: "新建分组",
        newSession: "新建会话",
        newSessionInGroup: "在此分组新建会话",
        sessionCreateFailed: "新建会话失败",
        newSubgroup: "新建子分组",
        rename: "重命名",
        deleteGroup: "删除分组",
        deleteTitle: "删除分组",
        deleteMessage: "删除「{name}」后，其中的会话和子分组会移到上一级，不会被删除。",
        ungrouped: "未分组",
        moveSession: "移动会话",
        noGroups: "暂无分组",
        orderSessions: "排序",
        orderGroups: "分组排序",
        orderByName: "按名称排序",
        orderTop: "移到最前",
        orderUp: "上移",
        orderDown: "下移",
        orderBottom: "移到最后",
        orderReset: "恢复默认顺序",
        removeFromGroup: "移出分组",
        newGroupAndMove: "新建分组并移入",
        showAll: "显示全部会话",
        expandAllGroups: "展开全部分组",
        collapseAllGroups: "折叠全部分组",
        nameLabel: "分组名称",
        namePlaceholder: "例如：需求分析",
        create: "创建",
        cancel: "取消",
        confirm: "确定",
        delete: "删除",
        expand: "展开",
        collapse: "折叠",
        groupDefault: "新分组",
        shownAll: "已展开全部会话",
        nameRequired: "请输入分组名称",
        moveTop: "移到顶层",
        emptyGroup: "空分组",
        groupMoved: "分组已移动",
        exportData: "导出分组数据",
        importData: "导入分组数据",
        exported: "分组数据已导出",
        importTitle: "导入分组数据",
        importMessage: "将用导入文件替换当前分组：{groups} 个分组、{sessions} 个已归类会话。此操作不会删除任何会话。",
        importConfirm: "替换",
        imported: "分组数据已导入",
        importFailed: "导入失败：文件不是有效的分组数据",
        exportFailed: "导出失败",
        importClearMessage: "导入文件不含任何分组：将清空当前所有分组（当前 {groups} 个），会话本身不会被删除。",
        importMergeMessage: "将把导入文件合并到当前分组：新增 {added} 组、更新 {updated} 组、归类变更 {changes} 条。现有分组和会话不会被删除。",
        importModeLabel: "导入方式",
        importModeReplace: "替换",
        importModeMerge: "合并",
        previewAdd: "将新增 {n} 组",
        previewUpdate: "将更新 {m} 组",
        previewChange: "归类变更 {k} 条",
        importedMerged: "分组数据已合并",
        importMergeData: "合并导入分组数据",
        importNothing: "没有需要合并的改动",
        autoExpand: "自动展开会话",
        autoExpandAlways: "总是",
        autoExpandNever: "从不",
        autoExpandGroupedOnly: "仅当分组会话被隐藏时",
        autoExpandChanged: "自动展开策略已更新",
        autoExpandNeverHint: "有分组会话被原生「显示更多」隐藏；可在工作区右键「自动展开会话」中改为自动展开",
        appearance: "外观",
        appearanceChanged: "分组外观已更新",
        colorBlue: "蓝",
        colorGreen: "绿",
        colorOrange: "橙",
        colorPurple: "紫",
        colorRed: "红",
        colorTeal: "青",
        colorPink: "粉",
        colorGray: "灰",
        iconFolder: "文件夹",
        iconStar: "星标",
        iconBug: "缺陷",
        iconBook: "文档",
        iconBulb: "想法",
        iconFlask: "实验",
        newGroupHint: "新建分组",
        manageGroups: "管理分组",
        manageGroupsTitle: "管理分组",
        filterGroups: "按名称过滤",
        selectAll: "全选",
        selectNone: "清除选择",
        selectedCount: "已选 {n} 个分组",
        moveSelectedTo: "移动到…",
        moveToTopLevel: "顶层",
        deleteSelected: "删除所选",
        deleteSelectedTitle: "删除所选分组",
        deleteSelectedMessage: "将删除 {n} 个分组；其中的会话和子分组会移到上一级，不会被删除。",
        deleteSelectedDone: "已删除 {n} 个分组",
        close: "关闭",
        panelEmpty: "暂无分组",
        moveBucketOther: "其他",
        clearGroups: "清空分组",
        clearGroupsTitle: "清空分组",
        clearGroupsMessage: "将清空「{name}」的全部分组（当前 {groups} 个），会话本身不会被删除。",
        groupsCleared: "分组已清空",
        saveFailed: "分组数据保存失败，未写入任何更改",
        externalUpdate: "已同步来自其他窗口或 Agent 的分组更新",
        hostUnavailable: "宿主持久化不可用，分组当前为只读",
        readOnly: "宿主未连接，分组当前为只读",
        copySessionIdLabel: "复制 Session ID",
        renameSession: "重命名会话",
        archiveSession: "归档会话",
        unarchiveSession: "取消归档",
        sessionActionUnavailable: "会话操作暂不可用",
        sessionActionFailed: "会话操作失败：{message}",
        titleTooLong: "会话标题超过 120 字节上限",
        batchSpecInvalid: "批量改名参数无效",
        sessionNotFound: "会话不存在或已不在当前工作区",
        batchRenameSessions: "批量重命名会话",
        batchRenameTitle: "批量重命名组内会话",
        batchModeAffix: "前后缀",
        batchModeSequence: "编号序列",
        batchPrefix: "前缀",
        batchSuffix: "后缀",
        batchStart: "起始编号",
        batchDigits: "编号位数（1–6）",
        batchRecursive: "包含子分组",
        batchIncludeArchived: "包含已归档会话",
        batchPreviewEmpty: "请填写要添加的前缀或后缀",
        batchPreviewBusy: "正在生成预览…",
        batchPreviewCount: "将改名 {changes} 条（共 {total} 条，跳过 {skipped} 条）",
        batchPreviewErrors: "有 {errors} 条标题无效，请调整后再应用",
        batchPreviewError: "预览失败：{message}",
        batchApply: "应用改名",
        batchApplying: "正在改名…",
        batchApplyFailed: "批量改名失败：{message}",
        batchRenamed: "已重命名 {n} 个会话",
        batchPartial: "已改名 {done} 条，失败 {failed} 条",
        archiveGroupSessions: "归档组内会话",
        unarchiveGroupSessions: "取消归档组内会话",
        batchArchiveConfirmTitle: "归档组内会话",
        batchArchiveConfirmMessage: "将归档 {n} 个会话（{name}）。归档保留记录，可随时取消归档。",
        batchArchiveActiveTitle: "归档运行中的会话",
        batchArchiveActiveMessage: "以下 {n} 个会话仍有活动，归档将停止它们：{list}。是否继续？",
        batchArchiveConfirm: "归档",
        batchArchiveDone: "已归档 {n} 个会话",
        batchArchivePartial: "已归档 {done} 个，失败 {failed} 个",
        batchUnarchiveConfirmTitle: "取消归档组内会话",
        batchUnarchiveConfirmMessage: "将从「{name}」恢复 {n} 个已归档会话。",
        batchUnarchiveDone: "已取消归档 {n} 个会话",
        batchUnarchivePartial: "已恢复 {done} 个，失败 {failed} 个",
        batchArchiveNothing: "组内没有可归档的会话",
        batchUnarchiveNothing: "组内没有已归档的会话",
        batchArchiveFailed: "批量归档失败：{message}",
        batchUnarchiveFailed: "批量取消归档失败：{message}",
        sessionIdCopied: "Session ID 已复制",
        sessionIdCopyFailed: "复制失败，请重试",
        groupRenamed: "分组已重命名",
        orderChanged: "排序已更新",
        sessionMoved: "会话已移动",
        sessionMovedTo: "会话已移动到「{name}」",
        sessionMovedOut: "会话已移出分组",
        groupDeleted: "已删除分组「{name}」",
        sessionOrderChanged: "会话顺序已更新",
        groupOrderChanged: "分组顺序已更新",
        orderResetDone: "已恢复默认顺序",
        miniMenuUnavailable: "右键菜单不可用",
        groupCrossWorkspace: "分组不能跨工作区移动",
        sessionCrossWorkspace: "会话不能跨工作区移动",
        unsupportedDrop: "不支持拖入的内容",
        undoneAction: "已撤销：{action}",
        redoneAction: "已重做：{action}",
        nothingToUndo: "没有可撤销的操作",
        nothingToRedo: "没有可重做的操作",
      },
      en: {
        newGroup: "New group",
        newSession: "New session",
        newSessionInGroup: "New session in this group",
        sessionCreateFailed: "Could not create a session",
        newSubgroup: "New subgroup",
        rename: "Rename",
        deleteGroup: "Delete group",
        deleteTitle: "Delete group",
        deleteMessage: "Deleting “{name}” moves its sessions and subgroups up one level. Nothing is deleted.",
        ungrouped: "Ungrouped",
        moveSession: "Move session",
        noGroups: "No groups yet",
        orderSessions: "Order",
        orderGroups: "Order groups",
        orderByName: "Sort by name",
        orderTop: "Move to first",
        orderUp: "Move up",
        orderDown: "Move down",
        orderBottom: "Move to last",
        orderReset: "Reset order",
        removeFromGroup: "Remove from group",
        newGroupAndMove: "New group and move here",
        showAll: "Show all sessions",
        expandAllGroups: "Expand all groups",
        collapseAllGroups: "Collapse all groups",
        nameLabel: "Group name",
        namePlaceholder: "e.g. Requirements",
        create: "Create",
        cancel: "Cancel",
        confirm: "Confirm",
        delete: "Delete",
        expand: "Expand",
        collapse: "Collapse",
        groupDefault: "New group",
        shownAll: "All sessions are shown",
        nameRequired: "Enter a group name",
        moveTop: "Move to top level",
        emptyGroup: "Empty group",
        groupMoved: "Group moved",
        exportData: "Export group data",
        importData: "Import group data",
        exported: "Group data exported",
        importTitle: "Import group data",
        importMessage: "Replaces the current groups with the imported file: {groups} groups and {sessions} grouped sessions. No session is ever deleted.",
        importConfirm: "Replace",
        imported: "Group data imported",
        importFailed: "Import failed: the file is not valid group data",
        exportFailed: "Export failed",
        importClearMessage: "The imported file contains no groups: this clears all current groups ({groups}). No session is deleted.",
        importMergeMessage: "Merges the imported file into the current groups: {added} new, {updated} updated and {changes} classification changes. No existing group or session is deleted.",
        importModeLabel: "Import mode",
        importModeReplace: "Replace",
        importModeMerge: "Merge",
        previewAdd: "{n} group(s) will be added",
        previewUpdate: "{m} group(s) will be updated",
        previewChange: "{k} classification change(s)",
        importedMerged: "Group data merged",
        importMergeData: "Merged group import",
        importNothing: "Nothing to merge",
        autoExpand: "Auto-expand sessions",
        autoExpandAlways: "Always",
        autoExpandNever: "Never",
        autoExpandGroupedOnly: "Only when grouped sessions are hidden",
        autoExpandChanged: "Auto-expand policy updated",
        autoExpandNeverHint: "Grouped sessions are hidden behind “Show more”; change this from the workspace menu → Auto-expand sessions",
        appearance: "Appearance",
        appearanceChanged: "Group appearance updated",
        colorBlue: "Blue",
        colorGreen: "Green",
        colorOrange: "Orange",
        colorPurple: "Purple",
        colorRed: "Red",
        colorTeal: "Teal",
        colorPink: "Pink",
        colorGray: "Gray",
        iconFolder: "Folder",
        iconStar: "Star",
        iconBug: "Bug",
        iconBook: "Document",
        iconBulb: "Idea",
        iconFlask: "Experiment",
        newGroupHint: "New group",
        manageGroups: "Manage groups",
        manageGroupsTitle: "Manage groups",
        filterGroups: "Filter by name",
        selectAll: "Select all",
        selectNone: "Clear selection",
        selectedCount: "{n} group(s) selected",
        moveSelectedTo: "Move to…",
        moveToTopLevel: "Top level",
        deleteSelected: "Delete selected",
        deleteSelectedTitle: "Delete selected groups",
        deleteSelectedMessage: "Deletes {n} group(s). Their sessions and subgroups move up one level and are never deleted.",
        deleteSelectedDone: "Deleted {n} group(s)",
        close: "Close",
        panelEmpty: "No groups yet",
        moveBucketOther: "Other",
        clearGroups: "Clear groups",
        clearGroupsTitle: "Clear groups",
        clearGroupsMessage: "This clears every group in “{name}” (currently {groups}). No session is deleted.",
        groupsCleared: "Groups cleared",
        saveFailed: "Could not save group data; no changes were written",
        externalUpdate: "Synced group changes from another window or Agent",
        hostUnavailable: "Host storage is unavailable; groups are read-only",
        readOnly: "Host is not connected; groups are read-only",
        copySessionIdLabel: "Copy Session ID",
        renameSession: "Rename session",
        archiveSession: "Archive session",
        unarchiveSession: "Unarchive",
        sessionActionUnavailable: "Session actions are unavailable",
        sessionActionFailed: "Session action failed: {message}",
        titleTooLong: "Session title exceeds 120 UTF-8 bytes",
        batchSpecInvalid: "Invalid batch rename options",
        sessionNotFound: "Session not found or no longer in this workspace",
        batchRenameSessions: "Batch rename sessions",
        batchRenameTitle: "Batch rename sessions in group",
        batchModeAffix: "Prefix / suffix",
        batchModeSequence: "Number sequence",
        batchPrefix: "Prefix",
        batchSuffix: "Suffix",
        batchStart: "Start number",
        batchDigits: "Digits (1–6)",
        batchRecursive: "Include subgroups",
        batchIncludeArchived: "Include archived sessions",
        batchPreviewEmpty: "Enter a prefix or suffix first",
        batchPreviewBusy: "Building preview…",
        batchPreviewCount: "Will rename {changes} (total {total}, skipped {skipped})",
        batchPreviewErrors: "{errors} titles are invalid; fix them before applying",
        batchPreviewError: "Preview failed: {message}",
        batchApply: "Apply rename",
        batchApplying: "Renaming…",
        batchApplyFailed: "Batch rename failed: {message}",
        batchRenamed: "Renamed {n} sessions",
        batchPartial: "Renamed {done}, failed {failed}",
        archiveGroupSessions: "Archive sessions in group",
        unarchiveGroupSessions: "Unarchive sessions in group",
        batchArchiveConfirmTitle: "Archive sessions in group",
        batchArchiveConfirmMessage: "Archive {n} sessions ({name}). Their history is kept and they can be unarchived later.",
        batchArchiveActiveTitle: "Archive sessions with active work",
        batchArchiveActiveMessage: "{n} sessions still have active work; archiving will stop them: {list}. Continue?",
        batchArchiveConfirm: "Archive",
        batchArchiveDone: "Archived {n} sessions",
        batchArchivePartial: "Archived {done}, failed {failed}",
        batchUnarchiveConfirmTitle: "Unarchive sessions in group",
        batchUnarchiveConfirmMessage: "Restore {n} archived sessions under \"{name}\".",
        batchUnarchiveDone: "Unarchived {n} sessions",
        batchUnarchivePartial: "Restored {done}, failed {failed}",
        batchArchiveNothing: "No sessions in this group can be archived",
        batchUnarchiveNothing: "No archived sessions in this group",
        batchArchiveFailed: "Batch archive failed: {message}",
        batchUnarchiveFailed: "Batch unarchive failed: {message}",
        sessionIdCopied: "Session ID copied",
        sessionIdCopyFailed: "Copy failed. Try again.",
        groupRenamed: "Group renamed",
        orderChanged: "Order updated",
        sessionMoved: "Session moved",
        sessionMovedTo: "Session moved to “{name}”",
        sessionMovedOut: "Session removed from its group",
        groupDeleted: "Deleted group “{name}”",
        sessionOrderChanged: "Session order updated",
        groupOrderChanged: "Group order updated",
        orderResetDone: "Default order restored",
        miniMenuUnavailable: "Context menu is unavailable",
        groupCrossWorkspace: "Groups cannot move across workspaces",
        sessionCrossWorkspace: "Sessions cannot move across workspaces",
        unsupportedDrop: "This item cannot be dropped here",
        undoneAction: "Undid {action}",
        redoneAction: "Redid {action}",
        nothingToUndo: "Nothing to undo",
        nothingToRedo: "Nothing to redo",
      },
    };

    const CSS = `
[data-dsh-st-section] { display: flex !important; flex-direction: column; }
[data-dsh-st-container] { display: contents; }
.dsh-st-groups-hidden { display: none !important; }
.dsh-st-group {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  margin-top: 2px;
  padding: 2px 8px 2px calc(var(--dsh-sidebar-row-padding, 12px) - var(--dsh-sidebar-paint-inset, 3px) + var(--dsh-workspace-indent, 0px) + var(--dsh-st-indent, 0px));
  border: 0;
  border-inline: var(--dsh-sidebar-paint-inset, 3px) solid transparent;
  border-radius: var(--dsw-radius-md, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #5f6368);
  font: 12px/16px var(--dsw-font-family, system-ui, -apple-system, "Segoe UI", sans-serif);
  text-align: start;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}
@media (hover: hover) {
  .dsh-st-group:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04)); }
}
.dsh-st-group:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, #2563eb); outline-offset: -2px; }
.dsh-st-group.dsh-st-drop { background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2563eb) 14%, transparent); box-shadow: inset 0 0 0 1px var(--dsw-alias-state-business-primary, #2563eb); }
.dsh-st-group.dsh-st-editing { cursor: default; }
.dsh-st-insert-before { box-shadow: inset 0 2px 0 0 var(--dsw-alias-state-business-primary, #2563eb); }
.dsh-st-insert-after { box-shadow: inset 0 -2px 0 0 var(--dsw-alias-state-business-primary, #2563eb); }
body[data-ds-dark-theme] .dsh-st-insert-before,
body[data-ds-dark-theme] .dsh-st-insert-after { box-shadow: inset 0 2px 0 0 var(--dsw-alias-state-business-primary, #5b8cff); }
body[data-ds-dark-theme] .dsh-st-insert-after { box-shadow: inset 0 -2px 0 0 var(--dsw-alias-state-business-primary, #5b8cff); }
.dsh-st-chevron { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; color: var(--dsw-alias-label-tertiary, #8a8f98); transition: transform 0.15s var(--ds-ease-in-out, ease); }
.dsh-st-group[aria-expanded="true"] .dsh-st-chevron { transform: rotate(90deg); }
.dsh-st-folder { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-st-group[data-dsh-st-virtual="1"] .dsh-st-folder { opacity: 0.5; }
/* R6: eight preset colours; mid-tone values stay readable on light and dark. */
.dsh-st-group[data-dsh-st-color="blue"] .dsh-st-folder { color: #2f6feb; }
.dsh-st-group[data-dsh-st-color="green"] .dsh-st-folder { color: #2e9e5b; }
.dsh-st-group[data-dsh-st-color="orange"] .dsh-st-folder { color: #d97706; }
.dsh-st-group[data-dsh-st-color="purple"] .dsh-st-folder { color: #7c3aed; }
.dsh-st-group[data-dsh-st-color="red"] .dsh-st-folder { color: #dc2626; }
.dsh-st-group[data-dsh-st-color="teal"] .dsh-st-folder { color: #0d9488; }
.dsh-st-group[data-dsh-st-color="pink"] .dsh-st-folder { color: #db2777; }
.dsh-st-group[data-dsh-st-color="gray"] .dsh-st-folder { color: #6b7280; }
/* R14: empty groups are visibly quieter. */
.dsh-st-group.dsh-st-empty .dsh-st-folder { opacity: 0.45; }
.dsh-st-group.dsh-st-empty .dsh-st-name { color: var(--dsw-alias-label-tertiary, #8a8f98); }
.dsh-st-newgroup {
  display: none;
  box-sizing: border-box;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  margin-top: 2px;
  padding: 2px 8px 2px calc(var(--dsh-sidebar-row-padding, 12px) - var(--dsh-sidebar-paint-inset, 3px) + var(--dsh-workspace-indent, 0px) + 22px);
  border: 0;
  border-radius: var(--dsw-radius-md, 12px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font: 12px/16px var(--dsw-font-family, system-ui, -apple-system, "Segoe UI", sans-serif);
  text-align: start;
  cursor: pointer;
}
[data-dsh-st-section]:hover .dsh-st-newgroup { display: flex; }
.dsh-st-newgroup:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04)); color: var(--dsw-alias-label-secondary, #5f6368); }
.dsh-st-newgroup:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, #2563eb); outline-offset: -2px; }
/* R10: touch devices have no hover, so the row actions stay visible and the
   group title opens its menu on a long press. */
@media (hover: none) {
  .dsh-st-group .dsh-st-actions { display: inline-flex !important; opacity: 0.72; }
  .dsh-st-newgroup { display: flex; }
  .dsh-st-group, .dsh-st-newgroup { min-height: 34px; }
}
.dsh-st-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-st-count { flex: none; color: var(--dsw-alias-label-tertiary, #8a8f98); font-size: 10px; line-height: 16px; }
.dsh-st-actions { flex: none; display: none; align-items: center; gap: 2px; }
@media (hover: hover) {
  .dsh-st-group:hover .dsh-st-actions { display: inline-flex; }
}
.dsh-st-group:focus-within .dsh-st-actions,
.dsh-st-group.dsh-st-editing .dsh-st-actions { display: inline-flex; }
.dsh-st-group[data-dsh-st-virtual="1"] .dsh-st-actions { display: none !important; }
.dsh-st-action {
  box-sizing: border-box;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.dsh-st-action:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06)); color: var(--dsw-alias-label-secondary, #5f6368); }
.dsh-st-action.dsh-st-danger:hover { background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 12%, transparent); color: var(--dsw-alias-state-error-primary, #dc2626); }
.dsh-st-input {
  box-sizing: border-box;
  width: 100%;
  min-width: 40px;
  padding: 0 3px;
  border: 0.5px solid var(--dsw-alias-border-l4, #c9ccd1);
  border-radius: var(--dsw-radius-sm, 4px);
  background: var(--dsw-alias-button-elevated-fill, #fff);
  color: inherit;
  font: inherit;
  line-height: 18px;
  outline: none;
}
.dsh-st-input:focus { border-color: var(--dsw-alias-state-business-primary, #2563eb); }
[data-dsh-st-depth] {
  padding-inline-start: calc(var(--dsh-sidebar-row-padding, 12px) - var(--dsh-sidebar-paint-inset, 3px) + var(--dsh-workspace-indent, 0px) + var(--dsh-st-indent, 0px)) !important;
}
[data-dsh-st-hidden="1"] { display: none !important; }
.dsh-st-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483600;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--dsw-alias-bg-mask-1, rgba(15, 18, 22, 0.3));
  animation: dsh-st-fade 0.12s ease-out;
}
.dsh-st-dialog {
  box-sizing: border-box;
  width: min(380px, calc(100vw - 48px));
  padding: 18px;
  border-radius: 12px;
  /* --dsw-alias-bg-elevated is not a token in DSH 0.2.2-rc.5; the elevated
     surface for floating panels is --dsw-alias-bg-layer-2 (light #fff / dark 850). */
  background: var(--dsw-alias-bg-layer-2, #fff);
  color: var(--dsw-alias-label-primary, #1f2328);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.24);
  font: 13px/1.55 var(--dsw-font-family, system-ui, -apple-system, "Segoe UI", sans-serif);
}
.dsh-st-dialog-title { margin: 0 0 8px; font-size: 14px; font-weight: 600; }
.dsh-st-dialog-message { margin: 0 0 14px; color: var(--dsw-alias-label-secondary, #5f6368); }
.dsh-st-dialog-label { display: block; margin-bottom: 6px; color: var(--dsw-alias-label-secondary, #5f6368); font-size: 12px; }
.dsh-st-dialog-field {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border: 0.5px solid var(--dsw-alias-border-l4, #c9ccd1);
  border-radius: 6px;
  background: var(--dsw-alias-button-elevated-fill, #fff);
  color: var(--dsw-alias-label-primary, #1f2328);
  font: inherit;
  outline: none;
}
.dsh-st-dialog-field:focus { border-color: var(--dsw-alias-state-business-primary, #2563eb); }
.dsh-st-dialog-error { min-height: 18px; margin-top: 6px; color: var(--dsw-alias-state-error-primary, #dc2626); font-size: 12px; }
/* Lifecycle / batch dialogs */
.dsh-st-form-grid { display: grid; gap: 8px; margin-bottom: 6px; }
.dsh-st-form-row { display: flex; gap: 8px; }
.dsh-st-form-row > label { flex: 1 1 0; min-width: 0; }
.dsh-st-check-row { display: flex; align-items: center; gap: 6px; margin-top: 8px; color: var(--dsw-alias-label-secondary, #5f6368); font-size: 12px; }
.dsh-st-check-row input { margin: 0; }
.dsh-st-dialog-field[hidden], .dsh-st-form-row[hidden] { display: none; }
.dsh-st-batch-preview { max-height: 150px; overflow: auto; }
.dsh-st-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.dsh-st-modes { display: flex; gap: 6px; margin: 0 0 12px; }
.dsh-st-mode {
  flex: 1 1 0;
  height: 28px;
  border: 0.5px solid var(--dsw-alias-border-l4, #c9ccd1);
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #5f6368);
  font: inherit;
  cursor: pointer;
}
.dsh-st-mode[aria-pressed="true"] {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill, #1f2328);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}
.dsh-st-mode:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04)); }
.dsh-st-mode[aria-pressed="true"]:hover { background: var(--dsw-alias-button-primary-fill, #1f2328); filter: brightness(1.04); }
/* Keyboard focus rings for our own controls, using the theme's ring tokens
   (the UA auto ring would otherwise paint black in both themes). */
.dsh-st-btn:focus-visible,
.dsh-st-mode:focus-visible,
.dsh-st-action:focus-visible,
.dsh-st-panel-check:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #2563eb));
  outline-offset: 1px;
}
.dsh-st-preview { margin: 0 0 4px; padding-inline-start: 18px; color: var(--dsw-alias-label-secondary, #5f6368); font-size: 12px; line-height: 1.6; }
.dsh-st-preview-item { list-style: disc; }
.dsh-st-panel { width: min(460px, calc(100vw - 48px)); }
.dsh-st-panel-list {
  box-sizing: border-box;
  max-height: 260px;
  overflow: auto;
  margin: 10px 0;
  border: 0.5px solid var(--dsw-alias-border-l4, #c9ccd1);
  border-radius: 8px;
  padding: 4px;
}
.dsh-st-panel-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding-inline-start: calc(var(--dsh-st-panel-indent, 0px) + 4px);
  border-radius: 6px;
  cursor: pointer;
}
.dsh-st-panel-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04)); }
.dsh-st-panel-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-st-panel-check { flex: none; }
.dsh-st-panel-empty { margin: 8px; color: var(--dsw-alias-label-tertiary, #8a8f98); font-size: 12px; }
.dsh-st-panel-toolbar { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.dsh-st-panel-toolbar .dsh-st-btn { height: 26px; padding: 0 8px; font-size: 12px; }
.dsh-st-panel-select {
  flex: 1 1 140px;
  height: 26px;
  border: 0.5px solid var(--dsw-alias-border-l4, #c9ccd1);
  border-radius: 6px;
  background: var(--dsw-alias-button-elevated-fill, #fff);
  color: var(--dsw-alias-label-primary, #1f2328);
  font: 12px/1 var(--dsw-font-family, system-ui, sans-serif);
}
.dsh-st-btn {
  height: 30px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4, #c9ccd1);
  border-radius: 6px;
  background: var(--dsw-alias-button-elevated-fill, #fff);
  color: var(--dsw-alias-label-primary, #1f2328);
  font: inherit;
  cursor: pointer;
}
.dsh-st-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04)); }
.dsh-st-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #1f2328); color: var(--dsw-alias-label-primary-foreground, #fff); }
.dsh-st-btn-primary:hover { background: var(--dsw-alias-button-primary-fill, #1f2328); filter: brightness(1.06); }
.dsh-st-btn-danger { border-color: transparent; background: var(--dsw-alias-state-error-primary, #dc2626); color: var(--dsw-alias-label-on-color, #fff); }
.dsh-st-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.dsh-st-toasts {
  position: fixed;
  left: 50%;
  bottom: 28px;
  z-index: 2147483700;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  pointer-events: none;
}
.dsh-st-toast {
  max-width: min(420px, calc(100vw - 48px));
  padding: 8px 14px;
  border-radius: 8px;
  /* The hovercard palette is dark in both themes, so the toast keeps the same
     contrast in light and dark mode instead of turning into a white block. */
  background: var(--dsw-alias-hovercard-bg, rgba(24, 28, 33, 0.92));
  color: var(--dsw-alias-hovercard-label-primary, #fff);
  font: 12px/18px var(--dsw-font-family, system-ui, -apple-system, "Segoe UI", sans-serif);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
  animation: dsh-st-fade 0.14s ease-out;
}
@keyframes dsh-st-fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .dsh-st-chevron, .dsh-st-backdrop, .dsh-st-toast { transition: none; animation: none; }
}

/* Copy Session ID shortcut hint appended to the session header context-menu row. */
.dsh-st-menu-shortcut {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 3px;
  margin-inline-start: auto;
  color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary, currentColor));
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  pointer-events: none;
}
.dsh-st-menu-key {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
}
.dsh-st-menu-key-sep { font: inherit; }

/* Dark theme.
   DSH 0.2.2-rc.5 resolves light/dark/system in its theme runtime and mirrors
   the result onto body[data-ds-dark-theme] (dsh-client-ui-theme
   src/boot-theme.ts, src/client/index.ts). That attribute — not
   prefers-color-scheme -- is authoritative, because an explicit light
   preference must win over a dark OS. Every surface below either uses a
   --dsw-alias-* token that the theme already redefines (checked by
   D:\\DSH-review\\test-theme.mjs) or is covered by this block: only genuinely
   raw colours (shadows, drag outline) need a dark value. */
body[data-ds-dark-theme] .dsh-st-dialog {
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.55);
}
body[data-ds-dark-theme] .dsh-st-toast {
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}
body[data-ds-dark-theme] .dsh-st-group {
  color: var(--dsw-alias-label-secondary, #c8ccd2);
}
body[data-ds-dark-theme] .dsh-st-input,
body[data-ds-dark-theme] .dsh-st-dialog-field {
  background: var(--dsw-alias-bg-layer-2, #2c2c2e);
  color: var(--dsw-alias-label-primary, #f2f4f7);
  border-color: var(--dsw-alias-border-l4, rgba(255, 255, 255, 0.2));
}
body[data-ds-dark-theme] .dsh-st-btn:not(.dsh-st-btn-primary):not(.dsh-st-btn-danger) {
  background: var(--dsw-alias-button-elevated-fill, #35353c);
  color: var(--dsw-alias-label-primary, #f2f4f7);
  border-color: var(--dsw-alias-border-l4, rgba(255, 255, 255, 0.2));
}
body[data-ds-dark-theme] .dsh-st-btn:not(.dsh-st-btn-primary):not(.dsh-st-btn-danger):hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08));
}
`;

    // ---------------------------------------------------------------------
    // Runtime state
    // ---------------------------------------------------------------------

    /** @type {{ version: number, workspaces: Record<string, WorkspaceState> }} */
    let state = emptyState();
    let ctxRef = null;
    let observer = null;
    let styleEl = null;
    let scheduled = false;
    let applying = false;
    let applyQueued = false;
    let disposed = false;
    let storageHandler = null;
    let editing = null;
    let toastEl = null;
    let toastElsHost = null;
    let dialogEls = [];
    let hostRpc = null;
    let hostMode = false;
    let hostLoaded = false;
    let hostRevision = 0;
    let hostUnavailableWarned = false;
    let hostPollTimer = null;
    let hostPolling = false;
    let hostWakeHandler = null;
    let rpcChain = Promise.resolve();
    let hydrateRetryTimer = null;
    let hydrateGeneration = 0;
    let hydrateRetryDelays = [1000, 4000, 16000];
    let historyPast = [];
    let historyFuture = [];
    let txn = null;
    let replaying = false;
    let historyShortcutDisposer = null;
    let copyShortcutFeature = null;
    let dragSessionState = null;
    let rovingFocus = null;
    let suppressClickUntil = 0;
    const sessionDragBound = new WeakSet();
    const expandedAttempted = new Set();
    const autoExpandWarned = new Set();
    const expanding = new Set();
    const expandAttempts = new Map();
    const sectionUis = new Map();
    const instance = { dispose: null };

    function emptyState() {
      return { version: 1, revision: 0, workspaces: {} };
    }

    function uid(prefix) {
      return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
    }

    function isZh() {
      const lang = (document.documentElement.lang || navigator.language || "").toLowerCase();
      return lang.startsWith("zh");
    }

    function t(key, vars) {
      const table = isZh() ? STRINGS.zh : STRINGS.en;
      let text = table[key] ?? STRINGS.en[key] ?? key;
      if (vars) {
        for (const [name, value] of Object.entries(vars)) text = text.split("{" + name + "}").join(String(value));
      }
      return text;
    }

    function icon(name) {
      const span = document.createElement("span");
      span.className = "dsh-st-icon";
      span.innerHTML = ICONS[name] || "";
      return span;
    }

    function delay(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    let debugEl = null;
    function debug(text, isError) {
      if (!DEBUG || typeof document === "undefined" || !document.body) return;
      if (!debugEl || !debugEl.isConnected) {
        debugEl = document.createElement("div");
        debugEl.id = MARK + "-debug";
        debugEl.style.cssText =
          "position:fixed;right:10px;bottom:10px;z-index:2147483750;" +
          "max-width:900px;padding:4px 8px;border-radius:6px;" +
          "font:11px/16px ui-monospace,Consolas,monospace;color:#fff;" +
          "background:rgba(24,28,33,.9);pointer-events:none;white-space:pre-wrap";
        document.body.append(debugEl);
      }
      debugEl.textContent = String(text);
      debugEl.style.background = isError ? "rgba(180,28,28,.94)" : "rgba(24,28,33,.9)";
    }

    // Diagnostic (temporary, prerelease 0.3.0-compat.6-diag.1): renders the
    // copy-shortcut diagnosis in a fixed box so a screenshot is enough.
    function copyDiagBox(info) {
      try {
        window.__DSH_ST_COPY_DEBUG__ = info;
        if (typeof document === "undefined" || !document.body || typeof document.getElementById !== "function") return;
        let box = document.getElementById(MARK + "-copy-diag");
        if (!box) {
          box = document.createElement("div");
          box.id = MARK + "-copy-diag";
          box.style.cssText =
            "position:fixed;left:8px;bottom:8px;z-index:2147483750;max-width:900px;padding:4px 8px;" +
            "border-radius:6px;font:11px/15px ui-monospace,Consolas,monospace;color:#fff;" +
            "background:rgba(24,28,33,.92);pointer-events:none;white-space:pre-wrap;word-break:break-all";
          document.body.append(box);
        }
        box.textContent = "copy-diag " + JSON.stringify(info);
      } catch {
        /* diagnostics must never interfere */
      }
    }

    function normalizePath(value) {
      return String(value || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    }

    function getService(name) {
      try {
        if (!ctxRef) return undefined;
        if (typeof ctxRef.get === "function") {
          const value = ctxRef.get(name);
          if (value !== undefined && value !== null) return value;
        }
        return ctxRef[name];
      } catch {
        return undefined;
      }
    }

    // ---------------------------------------------------------------------
    // Persistence
    // ---------------------------------------------------------------------

    function loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return emptyState();
        return sanitizeState(JSON.parse(raw));
      } catch (error) {
        console.warn("[" + MARK + "] could not read saved groups", error);
        return emptyState();
      }
    }

    function writeLocalCache() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (error) {
        console.warn("[" + MARK + "] could not save groups", error);
      }
    }

    function adoptAuthoritative(rawState, revision) {
      state = sanitizeState(rawState || emptyState());
      const nextRevision = Number.isFinite(revision)
        ? revision
        : Number.isFinite(state.revision)
          ? state.revision
          : 0;
      state.revision = nextRevision;
      hostRevision = nextRevision;
      writeLocalCache();
      scheduleApply();
    }

    function hasGroupData(value) {
      if (!value || value.version !== 1 || !value.workspaces || typeof value.workspaces !== "object") {
        return false;
      }
      return Object.values(value.workspaces).some(
        (workspace) => workspace && Array.isArray(workspace.groups) && workspace.groups.length > 0,
      );
    }

    function readMigrated() {
      try {
        return localStorage.getItem(HOST_MIGRATED_KEY) === "1";
      } catch {
        return false;
      }
    }

    function markMigrated() {
      try {
        localStorage.setItem(HOST_MIGRATED_KEY, "1");
      } catch {
        /* the marker is an optimisation only */
      }
    }

    /**
     * All Host RPCs (commands, loads, polls) go through one promise chain so a
     * command always sees the revision returned by the previous call.
     */
    function enqueueHost(task) {
      const next = rpcChain.then(task, task);
      rpcChain = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    }

    function rpcError(result, fallback) {
      const error = new Error(
        result && result.error && result.error.message ? result.error.message : fallback,
      );
      if (result && result.error && result.error.code) error.code = result.error.code;
      return error;
    }

    async function directLoadHost() {
      if (!hostRpc) throw rpcError(null, "host connection is unavailable");
      const result = await hostRpc.call(HOST_CHANNEL, "load", {});
      if (!result || result.ok !== true) throw rpcError(result, "load failed");
      return result.value && typeof result.value === "object" ? result.value : {};
    }

    async function loadHostState() {
      return enqueueHost(() => directLoadHost());
    }

    function isHostOfflineCode(code) {
      return (
        code === "session-tree/host_unavailable" ||
        code === "session-tree/service_unavailable" ||
        code === "session-tree/storage_corrupt" ||
        code === "session-tree/storage_unavailable"
      );
    }

    function remoteRevisionOf(value) {
      if (value && Number.isFinite(value.revision)) return value.revision;
      if (value && value.state && Number.isFinite(value.state.revision)) return value.state.revision;
      return 0;
    }

    function reportCommandFailure(error, options) {
      const code = error && error.code;
      if (code === "session-tree/stale_revision" || code === "session-tree/stale-revision") return "stale";
      if (isHostOfflineCode(code)) {
        hostMode = false;
        hostLoaded = false;
        toast(t("hostUnavailable"));
        return "offline";
      }
      console.warn("[" + MARK + "] host command failed", error);
      if (!(options && options.silent)) toast(t("saveFailed"));
      return "error";
    }

    /**
     * Submit one UI mutation to the Host. The Host is the only writer: this
     * function never edits local state before the Host has committed it.
     */
    async function sendUiCommand(command, args, options) {
      if (!hostRpc || !hostMode) {
        const error = new Error("host is not connected; groups are read-only");
        error.code = "session-tree/host_unavailable";
        if (!(options && options.silent) && hostLoaded === false && !hostUnavailableWarned) {
          toast(t("readOnly"));
        } else if (!(options && options.silent)) {
          toast(t("hostUnavailable"));
        }
        throw error;
      }
      return enqueueHost(async () => {
        let result;
        try {
          result = await hostRpc.call(HOST_CHANNEL, "command", {
            command,
            args: args || {},
            expectedRevision: hostRevision,
          });
        } catch (error) {
          hostMode = false;
          hostLoaded = false;
          toast(t("hostUnavailable"));
          throw error;
        }
        if (!result || result.ok !== true) {
          const error = rpcError(result, "command failed");
          const code = error.code;
          if (code === "session-tree/stale_revision" || code === "session-tree/stale-revision") {
            // Another window or an Agent committed first. Take the Host state
            // as authoritative, drop this window's undo lineage and tell the
            // user instead of overwriting the newer tree.
            try {
              const value = await directLoadHost();
              adoptAuthoritative(value.state || emptyState(), remoteRevisionOf(value));
              clearHistory();
              scheduleApply();
              toast(t("externalUpdate"));
            } catch (loadError) {
              hostMode = false;
              hostLoaded = false;
              toast(t("hostUnavailable"));
            }
          } else {
            reportCommandFailure(error, options);
          }
          throw error;
        }
        const value = result.value && typeof result.value === "object" ? result.value : {};
        adoptAuthoritative(value.state || emptyState(), remoteRevisionOf(value));
        return value;
      });
    }

    /**
     * Poll the Host revision while the page is visible. A different revision
     * means another window or an Agent changed the tree: adopt it, drop local
     * undo history and repaint without a full page reload.
     */
    async function pollHostState(notify) {
      if (disposed || !hostRpc || !hostMode || hostPolling) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      hostPolling = true;
      try {
        const value = await loadHostState();
        if (disposed || !hostMode) return;
        const remoteRevision = remoteRevisionOf(value);
        if (remoteRevision > hostRevision || (remoteRevision === hostRevision && value.changed === true)) {
          const before = workspacesSignature();
          const previousRevision = hostRevision;
          adoptAuthoritative(value.state || emptyState(), remoteRevision);
          clearHistory();
          if (notify && (remoteRevision !== previousRevision || before !== workspacesSignature())) {
            toast(t("externalUpdate"));
          }
        }
      } catch (error) {
        console.warn("[" + MARK + "] host poll failed", error);
      } finally {
        hostPolling = false;
      }
    }

    function startHostPolling() {
      if (typeof window === "undefined" || typeof document === "undefined") return;
      if (hostPollTimer === null) {
        hostPollTimer = window.setInterval(() => {
          if (!disposed && hostMode) void pollHostState(true);
        }, HOST_POLL_INTERVAL);
      }
      if (hostWakeHandler === null) {
        hostWakeHandler = () => {
          if (!disposed && hostMode && document.visibilityState !== "hidden") void pollHostState(true);
        };
        document.addEventListener("visibilitychange", hostWakeHandler);
        window.addEventListener("focus", hostWakeHandler);
      }
    }

    async function hydrateFromHost(rpc, attempt = 0) {
      hostRpc = rpc;
      const generation = ++hydrateGeneration;
      try {
        const value = await loadHostState();
        if (generation !== hydrateGeneration || disposed) return;
        hostMode = true;
        hostLoaded = true;
        hostUnavailableWarned = false;
        const remote = value.state;
        const remoteRevision = remoteRevisionOf(value);
        hostRevision = remoteRevision;
        const localRevision = Number.isFinite(state.revision) ? state.revision : 0;
        const mustMigrate =
          !readMigrated() &&
          hasGroupData(state) &&
          (localRevision > remoteRevision || !hasGroupData(remote));
        if (mustMigrate) {
          // First run after upgrading from the browser-only writer: move the
          // legacy localStorage tree to the Host with one explicit import.
          const mode = hasGroupData(remote) ? "merge" : "replace";
          const payload = { mode, state: sanitizeState(state) };
          const result = await enqueueHost(() =>
            rpc.call(HOST_CHANNEL, "command", {
              command: "state.import",
              args: payload,
              expectedRevision: remoteRevision,
            }),
          );
          if (generation !== hydrateGeneration || disposed) return;
          if (!result || result.ok !== true) throw rpcError(result, "local migration failed");
          const migrated = result.value || {};
          adoptAuthoritative(migrated.state || emptyState(), remoteRevisionOf(migrated));
          markMigrated();
          clearHistory();
          scheduleApply();
        } else {
          adoptAuthoritative(remote || emptyState(), remoteRevision);
          markMigrated();
          clearHistory();
        }
        startHostPolling();
      } catch (error) {
        if (generation !== hydrateGeneration || disposed) return;
        hostMode = false;
        hostLoaded = false;
        console.warn("[" + MARK + "] host storage unavailable; groups are read-only until it reconnects", error);
        if (attempt < hydrateRetryDelays.length) {
          const wait = hydrateRetryDelays[attempt];
          if (hydrateRetryTimer !== null) clearTimeout(hydrateRetryTimer);
          const scheduledGeneration = generation;
          hydrateRetryTimer = setTimeout(() => {
            hydrateRetryTimer = null;
            if (!disposed && scheduledGeneration === hydrateGeneration) void hydrateFromHost(rpc, attempt + 1);
          }, wait);
        } else if (!hostUnavailableWarned) {
          hostUnavailableWarned = true;
          toast(t("hostUnavailable"));
        }
      }
    }

    function countState(value) {
      let groups = 0;
      let sessions = 0;
      for (const workspace of Object.values(value.workspaces || {})) {
        if (!workspace) continue;
        groups += Array.isArray(workspace.groups) ? workspace.groups.length : 0;
        sessions += workspace.assignments ? Object.keys(workspace.assignments).length : 0;
      }
      return { groups, sessions };
    }

    function exportPayload() {
      return {
        format: "dsh-session-tree",
        version: 1,
        exportedAt: new Date().toISOString(),
        state,
      };
    }

    function exportJson() {
      return JSON.stringify(exportPayload(), null, 2);
    }

    function exportData() {
      try {
        const blob = new Blob([exportJson()], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "dsh-session-tree-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(t("exported"));
      } catch (error) {
        console.error("[" + MARK + "] could not export groups", error);
        toast(t("exportFailed"));
      }
    }

    function importDataFromText(text) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        toast(t("importFailed"));
        return;
      }
      const candidate = parsed && typeof parsed === "object" && parsed.state ? parsed.state : parsed;
      // Reject malformed files before offering the destructive "clear" path:
      // only a structurally valid state may replace (or clear) the groups.
      if (
        !candidate ||
        typeof candidate !== "object" ||
        candidate.version !== 1 ||
        !candidate.workspaces ||
        typeof candidate.workspaces !== "object" ||
        Array.isArray(candidate.workspaces)
      ) {
        toast(t("importFailed"));
        return;
      }
      openImportDialog({ next: sanitizeState(candidate) });
    }

    /**
     * Merge an imported state into the current one (R5).
     * Groups are matched by id (so re-importing the same file is idempotent);
     * a new group whose name collides with a sibling gets a unique suffix;
     * assignments and sessionOrder are merged per session.
     */
    function mergeStates(base, incoming) {
      const next = sanitizeState(base);
      const source = sanitizeState(incoming);
      for (const [wsId, ws] of Object.entries(source.workspaces)) {
        let target = next.workspaces[wsId];
        if (!target) {
          target = { groups: [], assignments: {}, sessionOrder: {}, ungroupedCollapsed: false };
          next.workspaces[wsId] = target;
        }
        for (const group of ws.groups) {
          const existing = target.groups.find((candidate) => candidate.id === group.id);
          if (existing) {
            existing.name = uniqueGroupName(target, group.parentId ?? null, group.name, existing.id);
            existing.parentId = group.parentId;
            existing.order = group.order;
            existing.collapsed = group.collapsed;
            if (group.color !== undefined) existing.color = group.color;
            if (group.icon !== undefined) existing.icon = group.icon;
          } else {
            const copy = Object.assign({}, group);
            copy.name = uniqueGroupName(target, group.parentId ?? null, group.name);
            target.groups.push(copy);
          }
        }
        const ids = new Set(target.groups.map((group) => group.id));
        for (const group of target.groups) {
          if (group.parentId && !ids.has(group.parentId)) group.parentId = null;
        }
        for (const [sessionId, groupId] of Object.entries(ws.assignments)) {
          if (ids.has(groupId)) target.assignments[sessionId] = groupId;
        }
        for (const [sessionId, order] of Object.entries(ws.sessionOrder)) {
          if (Number.isFinite(order)) target.sessionOrder[sessionId] = order;
        }
        if (ws.ungroupedCollapsed === true) target.ungroupedCollapsed = true;
      }
      return next;
    }

    /** Counts shown in the import preview; `merged` is the resulting state. */
    function previewMerge(base, incoming) {
      const source = sanitizeState(incoming);
      let added = 0;
      let updated = 0;
      let changes = 0;
      for (const [wsId, ws] of Object.entries(source.workspaces)) {
        const before = base.workspaces ? base.workspaces[wsId] : undefined;
        const ids = new Set((before ? before.groups : []).map((group) => group.id));
        for (const group of ws.groups) {
          if (ids.has(group.id)) updated += 1;
          else added += 1;
        }
        const beforeAssignments = (before && before.assignments) || {};
        for (const [sessionId, groupId] of Object.entries(ws.assignments)) {
          if (beforeAssignments[sessionId] !== groupId) changes += 1;
        }
      }
      return { added, updated, changes, merged: mergeStates(base, source) };
    }

    async function clearWorkspaceGroups(wsId) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      try {
        await withHistoryAsync("clearGroups", async () => {
          await sendUiCommand("workspace.clear", { workspaceId: wsId });
          expandedAttempted.delete(wsId);
          expandAttempts.delete(wsId);
          scheduleApply();
          toast(t("groupsCleared"));
        });
      } catch {
        /* Host failure keeps the tree unchanged and already reported it */
      }
    }

    function confirmClearGroups(wsId, displayTitle) {
      const ws = getWorkspace(wsId, false);
      const groups = ws ? ws.groups.length : 0;
      if (!groups) return;
      openConfirm({
        title: t("clearGroupsTitle"),
        message: t("clearGroupsMessage", { name: displayTitle || wsId, groups }),
        confirmText: t("clearGroups"),
        danger: true,
        onConfirm: () => clearWorkspaceGroups(wsId),
      });
    }

    function pickImportFile() {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json,.json";
      input.style.display = "none";
      input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        if (!file) {
          input.remove();
          return;
        }
        if (file.size > 4 * 1024 * 1024) {
          input.remove();
          toast(t("importFailed"));
          return;
        }
        file.text().then(
          (text) => {
            input.remove();
            importDataFromText(text);
          },
          (error) => {
            input.remove();
            console.warn("[" + MARK + "] could not read import file", error);
            toast(t("importFailed"));
          },
        );
      });
      document.body.append(input);
      input.click();
    }

    function sanitizeState(raw) {
      if (!raw || typeof raw !== "object" || raw.version !== 1 || !raw.workspaces || typeof raw.workspaces !== "object") {
        return emptyState();
      }
      const next = emptyState();
      next.revision = Number.isFinite(raw.revision) && raw.revision >= 0 ? Math.floor(raw.revision) : 0;
      for (const [wsId, value] of Object.entries(raw.workspaces)) {
        if (!wsId || !value || typeof value !== "object") continue;
        const ws = { groups: [], assignments: {}, sessionOrder: {}, ungroupedCollapsed: value.ungroupedCollapsed === true };
        if (AUTO_EXPAND_MODES.includes(value.autoExpand)) ws.autoExpand = value.autoExpand;
        const ids = new Set();
        for (const group of Array.isArray(value.groups) ? value.groups : []) {
          if (!group || typeof group !== "object") continue;
          const id = typeof group.id === "string" ? group.id : "";
          if (!id || ids.has(id) || id === UNGROUPED) continue;
          ids.add(id);
          const nextGroup = {
            id,
            name: typeof group.name === "string" && group.name.trim() ? group.name.trim().slice(0, 80) : t("groupDefault"),
            parentId: typeof group.parentId === "string" ? group.parentId : null,
            order: Number.isFinite(group.order) ? group.order : 0,
            collapsed: group.collapsed === true,
          };
          // R6: optional appearance fields; unknown values fall back to default
          // (no field) so old files and future values both load fine.
          if (GROUP_COLORS.includes(group.color)) nextGroup.color = group.color;
          if (GROUP_ICONS.includes(group.icon)) nextGroup.icon = group.icon;
          ws.groups.push(nextGroup);
        }
        for (const group of ws.groups) {
          if (group.parentId && !ids.has(group.parentId)) group.parentId = null;
        }
        // Break accidental parent cycles.
        for (const group of ws.groups) {
          const seen = new Set([group.id]);
          let cursor = group.parentId;
          while (cursor) {
            if (seen.has(cursor)) { group.parentId = null; break; }
            seen.add(cursor);
            const parent = ws.groups.find((candidate) => candidate.id === cursor);
            cursor = parent ? parent.parentId : null;
          }
        }
        if (value.assignments && typeof value.assignments === "object") {
          for (const [sessionId, groupId] of Object.entries(value.assignments)) {
            if (typeof sessionId === "string" && typeof groupId === "string" && ids.has(groupId)) {
              ws.assignments[sessionId] = groupId;
            }
          }
        }
        if (value.sessionOrder && typeof value.sessionOrder === "object") {
          for (const [sessionId, order] of Object.entries(value.sessionOrder)) {
            // R3: orders of sessions outside every group are kept as well —
            // they are the "ungrouped" bucket order. Rows that never show up
            // are inert, so retaining them is safe.
            if (typeof sessionId === "string" && Number.isFinite(order)) {
              ws.sessionOrder[sessionId] = order;
            }
          }
        }
        healDuplicateSessionOrder(ws);
        next.workspaces[wsId] = ws;
      }
      pruneEmptyWorkspaces(next);
      return next;
    }

    /**
     * Remove workspace entries that carry no grouping data at all (N5).
     * A workspace is kept as soon as it holds a group, a classification, a
     * bucket order, a collapsed bucket or an auto-expand preference.
     */
    function pruneEmptyWorkspaces(target) {
      const stateRef = target || state;
      if (!stateRef || !stateRef.workspaces || typeof stateRef.workspaces !== "object") return;
      for (const wsId of Object.keys(stateRef.workspaces)) {
        const ws = stateRef.workspaces[wsId];
        if (!ws || typeof ws !== "object") {
          delete stateRef.workspaces[wsId];
          continue;
        }
        if (Array.isArray(ws.groups) && ws.groups.length > 0) continue;
        if (ws.assignments && Object.keys(ws.assignments).length > 0) continue;
        if (ws.sessionOrder && Object.keys(ws.sessionOrder).length > 0) continue;
        if (ws.ungroupedCollapsed === true) continue;
        if (ws.autoExpand !== undefined) continue;
        delete stateRef.workspaces[wsId];
      }
    }

    /**
     * Repair historical values left behind by the old partial-render sorter:
     * sessions hidden behind the native watermark kept their old number, so a
     * group could contain duplicates (0,0 / 5,5 …). Only groups with duplicate
     * values are touched; they are sorted by their previous numbers and
     * renumbered 0..n-1, leaving membership and relative order intact.
     */
    function healDuplicateSessionOrder(ws) {
      const byGroup = new Map();
      for (const sessionId of Object.keys(ws.assignments)) {
        const groupId = ws.assignments[sessionId];
        const members = byGroup.get(groupId);
        if (members) members.push(sessionId);
        else byGroup.set(groupId, [sessionId]);
      }
      const ungrouped = Object.keys(ws.sessionOrder || {}).filter((sessionId) => !ws.assignments[sessionId]);
      if (ungrouped.length > 0) byGroup.set(UNGROUPED, ungrouped);
      for (const members of byGroup.values()) {
        if (members.length < 2) continue;
        const seen = new Set();
        let duplicated = false;
        for (const sessionId of members) {
          const order = ws.sessionOrder[sessionId];
          if (!Number.isFinite(order)) continue;
          if (seen.has(order)) {
            duplicated = true;
            break;
          }
          seen.add(order);
        }
        if (!duplicated) continue;
        const ordered = members.slice().sort((a, b) => {
          const aOrder = ws.sessionOrder[a];
          const bOrder = ws.sessionOrder[b];
          const aHas = Number.isFinite(aOrder);
          const bHas = Number.isFinite(bOrder);
          if (aHas && bHas && aOrder !== bOrder) return aOrder - bOrder;
          if (aHas !== bHas) return aHas ? -1 : 1;
          return members.indexOf(a) - members.indexOf(b);
        });
        ordered.forEach((sessionId, index) => {
          ws.sessionOrder[sessionId] = index;
        });
      }
    }

    function getWorkspace(wsId, create) {
      if (!wsId) return undefined;
      let ws = state.workspaces[wsId];
      if (!ws && create) {
        ws = { groups: [], assignments: {}, sessionOrder: {}, ungroupedCollapsed: false };
        state.workspaces[wsId] = ws;
      }
      return ws;
    }

    function findGroup(ws, groupId) {
      if (!ws || !groupId) return undefined;
      return ws.groups.find((group) => group.id === groupId);
    }

    function sortedChildren(ws, parentId) {
      const parent = parentId ?? null;
      return ws.groups
        .filter((group) => (group.parentId ?? null) === parent)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
    }

    function nextOrder(ws, parentId) {
      const children = sortedChildren(ws, parentId);
      let max = 0;
      for (const child of children) max = Math.max(max, child.order ?? 0);
      return max + 1;
    }

    function collectGroupIds(ws, rootId) {
      const ids = new Set([rootId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const group of ws.groups) {
          if (group.parentId && ids.has(group.parentId) && !ids.has(group.id)) {
            ids.add(group.id);
            changed = true;
          }
        }
      }
      return ids;
    }

    function uniqueGroupName(ws, parentId, base, excludeId) {
      const names = new Set(
        sortedChildren(ws, parentId)
          .filter((group) => group.id !== excludeId)
          .map((group) => group.name),
      );
      if (!names.has(base)) return base;
      for (let index = 2; index < 1000; index++) {
        const candidate = base + " " + index;
        if (!names.has(candidate)) return candidate;
      }
      return base + " " + Date.now().toString(36);
    }

    // ---------------------------------------------------------------------
    // Undo / redo (R1)
    //
    // History is an in-memory list of workspaces snapshots; it is never
    // persisted and never shared across windows. One entry = one user action:
    // a new group and its rename commit stay in the same unit, and any nested
    // mutation (for example a drop handler that calls moveSession) merges into
    // the unit that is already open.
    // ---------------------------------------------------------------------

    /**
     * Snapshot used for history equality and restore. Workspaces that carry no
     * grouping data are omitted: creating a group and cancelling it must not
     * become an undo unit just because the empty entry was cleaned up.
     */
    function workspacesSignature() {
      try {
        const normalized = {};
        for (const [wsId, ws] of Object.entries(state.workspaces || {})) {
          if (!ws) continue;
          const hasGroups = Array.isArray(ws.groups) && ws.groups.length > 0;
          const hasAssignments = ws.assignments && Object.keys(ws.assignments).length > 0;
          const hasOrders = ws.sessionOrder && Object.keys(ws.sessionOrder).length > 0;
          if (
            !hasGroups &&
            !hasAssignments &&
            !hasOrders &&
            ws.ungroupedCollapsed !== true &&
            ws.autoExpand === undefined
          ) {
            continue;
          }
          normalized[wsId] = ws;
        }
        return JSON.stringify(normalized);
      } catch {
        return "";
      }
    }

    function canUndo() {
      return historyPast.length > 0;
    }

    function canRedo() {
      return historyFuture.length > 0;
    }

    function clearHistory() {
      historyPast = [];
      historyFuture = [];
      txn = null;
    }

    function openHistoryTxn(label) {
      if (replaying) return;
      if (txn) {
        txn.depth += 1;
        return;
      }
      txn = { label, before: workspacesSignature(), depth: 0 };
    }

    function finishHistoryTxn() {
      const current = txn;
      if (!current) return;
      if (current.depth > 0) {
        current.depth -= 1;
        return;
      }
      txn = null;
      if (replaying) return;
      const after = workspacesSignature();
      if (after === current.before) return;
      historyPast.push({ label: current.label, before: current.before, after });
      if (historyPast.length > HISTORY_LIMIT) historyPast.shift();
      historyFuture = [];
    }

    /** Run one user action as a single history unit after its Host command succeeds. */
    async function withHistoryAsync(label, fn) {
      if (replaying) return fn();
      if (txn) {
        if (txn.label !== PENDING_RENAME_LABEL) return fn();
        finishHistoryTxn();
      }
      openHistoryTxn(label);
      try {
        return await fn();
      } finally {
        if (txn && txn.label === label) finishHistoryTxn();
      }
    }

    async function applyHistorySnapshot(snapshotJson) {
      let workspaces = {};
      try {
        const parsed = JSON.parse(snapshotJson);
        if (parsed && typeof parsed === "object") workspaces = parsed;
      } catch {
        workspaces = {};
      }
      txn = null;
      await sendUiCommand("state.restore", { state: { version: 1, revision: 0, workspaces } }, { silent: true });
      txn = null;
      scheduleApply();
    }

    async function undo() {
      if (!historyPast.length) {
        toast(t("nothingToUndo"));
        return false;
      }
      const stack = historyPast;
      const entry = stack.pop();
      try {
        await applyHistorySnapshot(entry.before);
      } catch {
        if (historyPast === stack) stack.push(entry);
        return false;
      }
      historyFuture.push(entry);
      toast(t("undoneAction", { action: t(entry.label) }));
      return true;
    }

    async function redo() {
      if (!historyFuture.length) {
        toast(t("nothingToRedo"));
        return false;
      }
      const stack = historyFuture;
      const entry = stack.pop();
      try {
        await applyHistorySnapshot(entry.after);
      } catch {
        if (historyFuture === stack) stack.push(entry);
        return false;
      }
      historyPast.push(entry);
      toast(t("redoneAction", { action: t(entry.label) }));
      return true;
    }

    /** Clear every group through the Host (also reachable from the Console API). */
    async function resetAllGroups() {
      await withHistoryAsync("reset", async () => {
        await sendUiCommand("state.restore", { state: emptyState() });
        scheduleApply();
      });
    }

    function isEditableTarget(target) {
      if (!target || typeof target !== "object") return false;
      const tag = String(target.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "OPTION") return true;
      if (target.isContentEditable === true) return true;
      try {
        if (
          typeof target.closest === "function" &&
          target.closest(
            "[contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only'], .cm-editor, .ProseMirror",
          )
        ) {
          return true;
        }
      } catch {
        /* optional */
      }
      return false;
    }

    /** Undo/redo keyboard handling; exported so tests can drive it directly. */
    function handleHistoryKey(event) {
      if (!event || event.defaultPrevented || event.isComposing) return false;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
      if (isEditableTarget(event.target)) return false;
      const key = String(event.key || "").toLowerCase();
      const wantsUndo = key === "z" && event.shiftKey !== true;
      const wantsRedo = (key === "z" && event.shiftKey === true) || key === "y";
      if (!wantsUndo && !wantsRedo) return false;
      const handled = wantsUndo ? canUndo() : canRedo();
      if (!handled) {
        void (wantsUndo ? undo() : redo());
        return false;
      }
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      void (wantsUndo ? undo() : redo());
      return true;
    }

    function installHistoryShortcuts() {
      // Bind in the bubble phase on `window`, after the platform's own
      // shortcuts: an editor that already consumed Ctrl+Z sets
      // defaultPrevented, and we leave its history alone.
      try {
        if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
        const listener = (event) => {
          if (disposed) return;
          handleHistoryKey(event);
        };
        window.addEventListener("keydown", listener, false);
        historyShortcutDisposer = () => {
          try {
            window.removeEventListener("keydown", listener, false);
          } catch {
            /* ignore */
          }
        };
      } catch {
        /* non-browser environment */
      }
    }

    // ---------------------------------------------------------------------
    // Section discovery and decoration
    // ---------------------------------------------------------------------

    function workspaceHeaders() {
      return Array.from(document.querySelectorAll('[data-row-key^="workspace:"]'));
    }

    function headerWorkspaceId(header) {
      const key = header.getAttribute("data-row-key") || "";
      return key.startsWith("workspace:") ? key.slice("workspace:".length) : "";
    }

    function sessionIdOf(row) {
      const key = row.getAttribute("data-row-key") || "";
      return key.startsWith("session:") ? key.slice("session:".length) : "";
    }

    /**
     * Official rows are wrapped by a HoverCard/Tooltip span, so the flex item
     * that carries `order` is the wrapper, while padding and row semantics
     * stay on the row itself. When a row is a direct child, it is its own
     * wrapper.
     */
    function wrapperOf(row) {
      const parent = row.parentElement;
      if (!parent) return row;
      if (parent.hasAttribute("data-dsh-st-section")) return row;
      return parent;
    }

    /**
     * The Workspace section a row belongs to: the wrapper's parent, i.e. the
     * element whose parent is the `role="tree"` list (or the nested
     * `role="group"` container).
     */
    function sectionForElement(element) {
      let node = element.parentElement;
      if (!node) return null;
      for (let depth = 0; node && depth < 6; depth++) {
        const parent = node.parentElement;
        if (!parent) return node;
        const role = parent.getAttribute("role");
        if (role === "tree" || role === "group") return node;
        node = parent;
      }
      return element.parentElement?.parentElement || element.parentElement;
    }

    function sectionForHeader(header) {
      return sectionForElement(header);
    }

    function headerInSection(section) {
      return section.querySelector('[data-row-key^="workspace:"]');
    }

    function sessionRowsInSection(section) {
      return Array.from(section.querySelectorAll('[data-row-key^="session:"]')).filter(
        (row) => sectionForElement(row) === section,
      );
    }

    function overflowInSection(section) {
      return Array.from(section.querySelectorAll('[data-row-key^="overflow:"]')).find(
        (row) => sectionForElement(row) === section,
      );
    }

    function findSectionByWorkspace(wsId) {
      for (const [section, ui] of sectionUis) {
        if (ui.wsId === wsId && section.isConnected) return section;
      }
      for (const header of workspaceHeaders()) {
        if (headerWorkspaceId(header) === wsId) return sectionForHeader(header);
      }
      return null;
    }

    function ensureSectionUi(section, wsId) {
      let ui = sectionUis.get(section);
      const header = headerInSection(section);
      if (ui && (!section.contains(ui.container) || ui.header !== header)) {
        for (const unsubscribe of ui.listeners) {
          try {
            unsubscribe();
          } catch {
            /* ignore */
          }
        }
        ui.container.remove();
        ui = undefined;
      }
      if (ui) {
        ui.wsId = wsId;
        return ui;
      }
      if (!section.hasAttribute("data-dsh-st-section")) {
        section.setAttribute("data-dsh-st-section", "");
      }
      section.setAttribute("data-dsh-st-ws", wsId);

      const container = document.createElement("div");
      container.setAttribute("data-dsh-st-container", "");
      container.className = "dsh-st-groups";
      section.append(container);

      ui = { wsId, section, header, container, headers: new Map(), listeners: [], tempDropEl: null, newGroupButton: null };
      sectionUis.set(section, ui);
      installWorkspaceDropTarget(ui);
      return ui;
    }

    function installWorkspaceDropTarget(ui) {
      const header = headerInSection(ui.section);
      if (!header) return;
      const hasGroup = (event) => {
        try {
          return Array.from(event.dataTransfer?.types || []).includes(GROUP_MIME);
        } catch {
          return false;
        }
      };
      const over = (event) => {
        if (!hasGroup(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        header.classList.add("dsh-st-drop");
      };
      const leave = (event) => {
        if (!hasGroup(event)) return;
        header.classList.remove("dsh-st-drop");
      };
      const drop = (event) => {
        if (!hasGroup(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        header.classList.remove("dsh-st-drop");
        try {
          const payload = JSON.parse(event.dataTransfer.getData(GROUP_MIME) || "{}");
          if (!payload || typeof payload !== "object" || !payload.groupId) {
            toast(t("unsupportedDrop"));
          } else if (payload.workspaceId !== ui.wsId) {
            toast(t("groupCrossWorkspace"));
          } else {
            moveGroup(ui.wsId, payload.groupId, null);
          }
        } catch {
          toast(t("unsupportedDrop"));
        }
      };
      header.addEventListener("dragover", over, true);
      header.addEventListener("dragleave", leave, true);
      header.addEventListener("drop", drop, true);
      ui.listeners.push(() => {
        header.removeEventListener("dragover", over, true);
        header.removeEventListener("dragleave", leave, true);
        header.removeEventListener("drop", drop, true);
      });

      // R3: dragging a session over the workspace background targets the
      // "ungrouped" bucket. Rows and group headers keep their own handlers so
      // the official in-row reorder and the grouping drop stay untouched.
      const isSessionDrag = (event) => {
        try {
          const types = Array.from(event.dataTransfer?.types || []);
          // Session rows publish `text/plain = sessionId`. Rich text / URLs /
          // files also carry text/plain, so exclude them to avoid showing the
          // "ungrouped" drop target for unrelated gestures.
          if (types.includes(GROUP_MIME)) return false;
          if (types.includes(SESSION_MIME)) return true;
          if (types.includes("text/html") || types.includes("text/uri-list") || types.includes("Files")) return false;
          return types.includes("text/plain");
        } catch {
          return false;
        }
      };
      const ownsEvent = (event) => {
        const target = event.target;
        if (!target || typeof target.closest !== "function") return true;
        if (target.closest('[data-row-key^="session:"]')) return false;
        if (target.closest(".dsh-st-group")) return false;
        if (target.closest("[data-dsh-st-temp-drop]")) return false;
        return true;
      };
      const sectionOver = (event) => {
        if (!isSessionDrag(event) || !ownsEvent(event)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        showUngroupedDropTarget(ui);
      };
      const sectionLeave = (event) => {
        if (!isSessionDrag(event)) return;
        if (event.relatedTarget && typeof ui.section.contains === "function" && ui.section.contains(event.relatedTarget)) return;
        hideUngroupedDropTarget(ui);
      };
      const sectionDrop = (event) => {
        if (!isSessionDrag(event) || !ownsEvent(event)) return;
        event.preventDefault();
        event.stopPropagation();
        hideUngroupedDropTarget(ui);
        const sessionId = event.dataTransfer.getData("text/plain");
        if (!sessionId || !sessionId.startsWith("session-")) {
          toast(t("unsupportedDrop"));
          return;
        }
        const sessionWorkspace = workspaceForSession(sessionId);
        if (sessionWorkspace && sessionWorkspace !== ui.wsId) {
          toast(t("sessionCrossWorkspace"));
          return;
        }
        moveSession(ui.wsId, sessionId, null);
      };
      const dragEnd = () => {
        dragSessionState = null;
        for (const marked of Array.from(ui.section.querySelectorAll?.(".dsh-st-insert-before, .dsh-st-insert-after") || [])) {
          marked.classList.remove("dsh-st-insert-before");
          marked.classList.remove("dsh-st-insert-after");
        }
        hideUngroupedDropTarget(ui);
      };
      ui.section.addEventListener("dragover", sectionOver, false);
      ui.section.addEventListener("dragleave", sectionLeave, false);
      ui.section.addEventListener("drop", sectionDrop, false);
      const unbindWindow = onWindowEvent("dragend", dragEnd, true);
      ui.listeners.push(() => {
        ui.section.removeEventListener("dragover", sectionOver, false);
        ui.section.removeEventListener("dragleave", sectionLeave, false);
        ui.section.removeEventListener("drop", sectionDrop, false);
        unbindWindow();
        hideUngroupedDropTarget(ui);
      });
    }

    /** Attach a window listener; returns a disposer that is safe in tests. */
    function onWindowEvent(type, handler, capture) {
      try {
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
          window.addEventListener(type, handler, capture === true);
          return () => {
            try {
              window.removeEventListener(type, handler, capture === true);
            } catch {
              /* ignore */
            }
          };
        }
      } catch {
        /* non-browser environment */
      }
      return () => {};
    }

    /**
     * While a session is dragged over the workspace background, show the
     * "ungrouped" bucket as a drop target. The real header is highlighted when
     * it is already rendered; otherwise a temporary row is appended.
     */
    function showUngroupedDropTarget(ui) {
      if (!ui || !ui.section || !ui.section.isConnected) return null;
      const existing = ui.headers.get(UNGROUPED);
      if (existing && existing.isConnected && ui.container.contains(existing)) {
        existing.classList.add("dsh-st-drop");
        ui.tempDropEl = existing;
        return existing;
      }
      if (ui.tempDropEl && ui.container.contains(ui.tempDropEl)) return ui.tempDropEl;
      const header = createGroupHeader(ui.wsId, { id: UNGROUPED, name: t("ungrouped") }, true);
      header.dataset.dshStTempDrop = "1";
      header.style.order = String(OVERFLOW_ORDER - 1);
      header.classList.add("dsh-st-drop");
      ui.container.append(header);
      ui.tempDropEl = header;
      return header;
    }

    function hideUngroupedDropTarget(ui) {
      if (!ui) return;
      const element = ui.tempDropEl;
      ui.tempDropEl = null;
      if (!element) return;
      element.classList.remove("dsh-st-drop");
      if (element.dataset.dshStTempDrop === "1") element.remove();
    }

    function resetRow(row) {
      const wrapper = wrapperOf(row);
      wrapper.classList.remove("dsh-st-hidden");
      wrapper.style.removeProperty("order");
      delete wrapper.dataset.dshStHidden;
      row.classList.remove("dsh-st-hidden");
      row.style.removeProperty("order");
      row.style.removeProperty("--dsh-st-indent");
      delete row.dataset.dshStDepth;
      delete row.dataset.dshStHidden;
    }

    function resetSection(ui) {
      if (ui.container.childElementCount > 0) ui.container.replaceChildren();
      ui.headers.clear();
      ui.tempDropEl = null;
      ui.container.style.display = "none";
      for (const row of sessionRowsInSection(ui.section)) resetRow(row);
      const overflow = overflowInSection(ui.section);
      if (overflow) resetRow(overflow);
    }

    // ---------------------------------------------------------------------
    // Group tree plan
    // ---------------------------------------------------------------------

    function sessionOrderOf(ws, sessionId, fallback) {
      const order = ws && ws.sessionOrder ? ws.sessionOrder[sessionId] : undefined;
      return Number.isFinite(order) ? order : fallback;
    }

    function buildPlan(ws, rows) {
      const groups = ws ? ws.groups : [];
      const assignments = ws ? ws.assignments : {};
      const rowIds = rows.map(sessionIdOf);
      const groupIds = new Set(groups.map((group) => group.id));
      const byParent = new Map();
      for (const group of groups) {
        const parentId = group.parentId && groupIds.has(group.parentId) ? group.parentId : null;
        const list = byParent.get(parentId) || [];
        list.push(group);
        byParent.set(parentId, list);
      }
      for (const list of byParent.values()) {
        list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
      }
      const directCount = new Map();
      for (const id of rowIds) {
        const groupId = assignments[id];
        if (groupId && groupIds.has(groupId)) directCount.set(groupId, (directCount.get(groupId) || 0) + 1);
      }
      const totals = new Map();
      const totalOf = (groupId) => {
        if (totals.has(groupId)) return totals.get(groupId);
        let total = directCount.get(groupId) || 0;
        for (const child of byParent.get(groupId) || []) total += totalOf(child.id);
        totals.set(groupId, total);
        return total;
      };

      const plan = [];
      const seen = new Set();
      const walk = (parentId, depth) => {
        const siblings = byParent.get(parentId) || [];
        for (let position = 0; position < siblings.length; position++) {
          const group = siblings[position];
          plan.push({
            type: "group",
            group,
            depth,
            collapsed: group.collapsed === true,
            count: totalOf(group.id),
            virtual: false,
            posinset: position + 1,
            setsize: siblings.length,
          });
          if (group.collapsed === true) continue;
          walk(group.id, depth + 1);
          const members = [];
          for (let index = 0; index < rows.length; index++) {
            if (assignments[rowIds[index]] !== group.id) continue;
            members.push({ row: rows[index], id: rowIds[index], index });
          }
          members.sort(
            (a, b) => sessionOrderOf(ws, a.id, a.index) - sessionOrderOf(ws, b.id, b.index) || a.index - b.index,
          );
          for (const member of members) {
            plan.push({ type: "session", row: member.row, id: member.id, depth: depth + 1 });
            seen.add(member.id);
          }
        }
      };
      walk(null, 0);

      const ungroupedMembers = [];
      for (let index = 0; index < rows.length; index++) {
        const groupId = assignments[rowIds[index]];
        if (groupId && groupIds.has(groupId)) continue;
        ungroupedMembers.push({ row: rows[index], id: rowIds[index], index });
      }
      ungroupedMembers.sort(
        (a, b) => sessionOrderOf(ws, a.id, a.index) - sessionOrderOf(ws, b.id, b.index) || a.index - b.index,
      );
      const ungroupedCollapsed = ws ? ws.ungroupedCollapsed === true : false;
      // R3: an empty bucket is not a row. The virtual "ungrouped" header only
      // exists while it holds sessions (or while a session is dragged over the
      // workspace as a drop target).
      if (ungroupedMembers.length > 0) {
        const topLevelGroups = (byParent.get(null) || []).length;
        plan.push({
          type: "group",
          group: { id: UNGROUPED, name: t("ungrouped") },
          depth: 0,
          collapsed: ungroupedCollapsed,
          count: ungroupedMembers.length,
          virtual: true,
          posinset: topLevelGroups + 1,
          setsize: topLevelGroups + 1,
        });
        if (!ungroupedCollapsed) {
          for (const member of ungroupedMembers) {
            plan.push({ type: "session", row: member.row, id: member.id, depth: 1 });
            seen.add(member.id);
          }
        }
      }

      return { plan, seen };
    }

    function ensureGroupHeader(ui, wsId, item) {
      const group = item.group;
      let header = ui.headers.get(group.id);
      if (header && !ui.container.contains(header)) {
        ui.headers.delete(group.id);
        header = undefined;
      }
      if (!header) {
        header = createGroupHeader(wsId, group, item.virtual);
        ui.headers.set(group.id, header);
        ui.container.append(header);
      }

      header.style.order = String(item.order);
      header.dataset.dshStGroup = group.id;
      header.dataset.dshStWs = wsId;
      header.dataset.dshStVirtual = item.virtual ? "1" : "0";
      header.dataset.dshStParent = group.parentId || "";
      header.style.setProperty("--dsh-st-indent", INDENT_BASE + item.depth * INDENT_STEP + "px");
      header.setAttribute("aria-expanded", item.collapsed ? "false" : "true");
      // R6: optional appearance; R14: empty groups look different.
      if (group.color) header.dataset.dshStColor = group.color;
      else delete header.dataset.dshStColor;
      if (group.icon) header.dataset.dshStIcon = group.icon;
      else delete header.dataset.dshStIcon;
      const folderEl = header.querySelector(".dsh-st-folder");
      if (folderEl) {
        const iconName = GROUP_ICONS.includes(group.icon) ? group.icon : "folder";
        if (folderEl.dataset.dshStIcon !== iconName) {
          folderEl.innerHTML = ICONS[iconName] || ICONS.folder;
          folderEl.dataset.dshStIcon = iconName;
        }
      }
      header.classList.toggle("dsh-st-empty", item.count === 0);
      // R8: real tree semantics for screen readers.
      header.setAttribute("aria-level", String(item.depth + 1));
      if (Number.isFinite(item.posinset)) header.setAttribute("aria-posinset", String(item.posinset));
      if (Number.isFinite(item.setsize)) header.setAttribute("aria-setsize", String(item.setsize));
      // Roving tabindex: one tab stop per workspace tree.
      header.tabIndex = ui.activeRoving === group.id ? 0 : -1;
      header.title = item.count === 0 ? group.name + " · " + t("emptyGroup") : group.name;

      const countEl = header.querySelector(".dsh-st-count");
      if (countEl && countEl.textContent !== String(item.count)) countEl.textContent = String(item.count);

      const nameEl = header.querySelector(".dsh-st-name");
      const isEditing = editing && editing.wsId === wsId && editing.groupId === group.id;
      if (nameEl) {
        if (isEditing) {
          header.classList.add("dsh-st-editing");
          renderRenameInput(header, nameEl, editing);
        } else {
          header.classList.remove("dsh-st-editing");
          const input = nameEl.querySelector("input");
          if (input) input.remove();
          if (nameEl.textContent !== group.name) nameEl.textContent = group.name;
        }
      }

      const actions = header.querySelector(".dsh-st-actions");
      if (actions) actions.style.display = item.virtual ? "none" : "";
      header.__dshStUi = ui;
      return header;
    }

    /** Group headers of a section in visual order (CSS `order`, not DOM order). */
    function groupHeadersInSection(ui) {
      if (!ui || !ui.container) return [];
      const headers = [];
      for (const child of Array.from(ui.container.children || [])) {
        if (!child || !child.classList || typeof child.classList.contains !== "function") continue;
        if (!child.classList.contains("dsh-st-group")) continue;
        if (child.classList.contains("dsh-st-hidden")) continue;
        headers.push(child);
      }
      headers.sort((a, b) => (Number(a.style && a.style.order) || 0) - (Number(b.style && b.style.order) || 0));
      return headers;
    }

    function sectionUiForHeader(header) {
      if (header && header.__dshStUi) return header.__dshStUi;
      const section = header ? sectionForElement(header) : null;
      return section ? sectionUis.get(section) : undefined;
    }

    function focusGroupHeader(wsId, header) {
      if (!header) return false;
      const ui = sectionUiForHeader(header);
      const groupId = header.dataset ? header.dataset.dshStGroup : undefined;
      if (ui && groupId) {
        rovingFocus = { wsId, groupId };
        ui.activeRoving = groupId;
        for (const sibling of groupHeadersInSection(ui)) sibling.tabIndex = sibling === header ? 0 : -1;
      }
      if (typeof header.focus === "function") header.focus();
      return true;
    }

    /** Arrow/Home/End navigation over the group tree (R8). */
    function handleGroupTreeKey(wsId, groupId, key) {
      const section = findSectionByWorkspace(wsId);
      const ui = section ? sectionUis.get(section) : undefined;
      if (!ui) return false;
      const headers = groupHeadersInSection(ui);
      if (!headers.length) return false;
      const current = headers.find((header) => header.dataset.dshStGroup === groupId);
      const index = current ? headers.indexOf(current) : -1;
      if (key === "ArrowDown") {
        return index >= 0 && index + 1 < headers.length ? focusGroupHeader(wsId, headers[index + 1]) : false;
      }
      if (key === "ArrowUp") return index > 0 ? focusGroupHeader(wsId, headers[index - 1]) : false;
      if (key === "Home") return focusGroupHeader(wsId, headers[0]);
      if (key === "End") return focusGroupHeader(wsId, headers[headers.length - 1]);
      const ws = getWorkspace(wsId, false);
      const isVirtual = groupId === UNGROUPED;
      const group = isVirtual ? undefined : findGroup(ws, groupId);
      if (key === "ArrowRight") {
        if (isVirtual) {
          if (ws && ws.ungroupedCollapsed) {
            toggleGroup(wsId, UNGROUPED);
            return true;
          }
          return false;
        }
        if (!group) return false;
        if (group.collapsed) {
          toggleGroup(wsId, groupId);
          return true;
        }
        const child = headers.slice(index + 1).find((header) => header.dataset.dshStParent === groupId);
        return child ? focusGroupHeader(wsId, child) : false;
      }
      if (key === "ArrowLeft") {
        if (isVirtual) {
          if (ws && !ws.ungroupedCollapsed) {
            toggleGroup(wsId, UNGROUPED);
            return true;
          }
          return false;
        }
        if (!group) return false;
        if (!group.collapsed) {
          const hasChildren = ws.groups.some((candidate) => candidate.parentId === groupId);
          const hasSessions = Object.values(ws.assignments).some((assigned) => assigned === groupId);
          if (hasChildren || hasSessions) {
            toggleGroup(wsId, groupId);
            return true;
          }
        }
        if (!group.parentId) return false;
        const parentHeader = headers.find((header) => header.dataset.dshStGroup === group.parentId);
        return parentHeader ? focusGroupHeader(wsId, parentHeader) : false;
      }
      return false;
    }

    function createNewGroupButton(wsId) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dsh-st-newgroup";
      button.setAttribute("data-dsh-st-new-group", "1");
      button.style.order = String(OVERFLOW_ORDER - 2);
      button.textContent = "+ " + t("newGroupHint");
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        createGroup(wsId, null);
      });
      return button;
    }

    function createGroupHeader(wsId, group, virtual) {
      const header = document.createElement("div");
      header.className = "dsh-st-group";
      header.setAttribute("role", "treeitem");
      header.tabIndex = 0;
      header.innerHTML =
        '<span class="dsh-st-chevron" aria-hidden="true">' +
        ICONS.chevron +
        "</span>" +
        '<span class="dsh-st-folder" aria-hidden="true">' +
        ICONS.folder +
        "</span>" +
        '<span class="dsh-st-name"></span>' +
        '<span class="dsh-st-count"></span>' +
        '<span class="dsh-st-actions">' +
        '<button type="button" class="dsh-st-action" data-action="subgroup" title="' +
        escapeAttr(t("newSubgroup")) +
        '" aria-label="' +
        escapeAttr(t("newSubgroup")) +
        '">' +
        ICONS.plus +
        "</button>" +
        '<button type="button" class="dsh-st-action" data-action="rename" title="' +
        escapeAttr(t("rename")) +
        '" aria-label="' +
        escapeAttr(t("rename")) +
        '">' +
        ICONS.pencil +
        "</button>" +
        '<button type="button" class="dsh-st-action dsh-st-danger" data-action="delete" title="' +
        escapeAttr(t("deleteGroup")) +
        '" aria-label="' +
        escapeAttr(t("deleteGroup")) +
        '">' +
        ICONS.trash +
        "</button>" +
        "</span>";

      let clickTimer = null;
      const clearClickTimer = () => {
        if (clickTimer !== null) {
          clearTimeout(clickTimer);
          clickTimer = null;
        }
      };
      header.addEventListener("click", (event) => {
        if (Date.now() < suppressClickUntil) return;
        if (event.target.closest("button, input")) return;
        if (virtual) {
          // The virtual "ungrouped" row has no rename gesture; toggle at once.
          toggleGroup(wsId, UNGROUPED);
          return;
        }
        // A double click fires two `click` events before `dblclick`; toggle
        // after a short delay so the rename gesture does not also collapse
        // and re-expand the group.
        if (typeof event.detail === "number" && event.detail > 1) {
          clearClickTimer();
          return;
        }
        clearClickTimer();
        clickTimer = setTimeout(() => {
          clickTimer = null;
          if (disposed || !header.isConnected) return;
          toggleGroup(wsId, group.id);
        }, 200);
      });
      header.addEventListener("dblclick", (event) => {
        clearClickTimer();
        if (virtual || event.target.closest("button, input")) return;
        beginRename(wsId, group.id, false);
      });
      header.addEventListener("keydown", (event) => {
        if (event.target !== header) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (virtual) toggleGroup(wsId, UNGROUPED);
          else toggleGroup(wsId, group.id);
        } else if (event.key === "F2" && !virtual) {
          event.preventDefault();
          beginRename(wsId, group.id, false);
        } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
          // Keyboard equivalent of the group context menu (R8/R11).
          event.preventDefault();
          const rect = typeof header.getBoundingClientRect === "function" ? header.getBoundingClientRect() : null;
          const x = rect ? rect.left + 8 : 0;
          const y = rect ? rect.bottom : 0;
          if (virtual) openUngroupedMiniMenu(wsId, x, y);
          else openGroupMiniMenu(wsId, group.id, x, y);
        } else if (handleGroupTreeKey(wsId, group.id, event.key)) {
          event.preventDefault();
        }
      });
      // Roving tabindex bookkeeping (R8): the focused header becomes the tab stop.
      header.addEventListener("focus", () => {
        rovingFocus = { wsId, groupId: group.id };
        const owner = header.__dshStUi;
        if (!owner) return;
        owner.activeRoving = group.id;
        for (const sibling of groupHeadersInSection(owner)) {
          sibling.tabIndex = sibling === header ? 0 : -1;
        }
      });
      // R10: long press opens the same menu on touch devices.
      let pressTimer = null;
      let pressPoint = null;
      const clearPress = () => {
        if (pressTimer !== null) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
        pressPoint = null;
      };
      header.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse") return;
        if (event.target && typeof event.target.closest === "function" && event.target.closest("button, input")) return;
        clearPress();
        pressPoint = { x: event.clientX, y: event.clientY };
        pressTimer = setTimeout(() => {
          pressTimer = null;
          const point = pressPoint || { x: 0, y: 0 };
          suppressClickUntil = Date.now() + 600;
          if (virtual) openUngroupedMiniMenu(wsId, point.x, point.y);
          else openGroupMiniMenu(wsId, group.id, point.x, point.y);
        }, LONG_PRESS_MS);
      });
      header.addEventListener("pointermove", (event) => {
        if (pressTimer === null || !pressPoint) return;
        if (Math.abs(event.clientX - pressPoint.x) > 6 || Math.abs(event.clientY - pressPoint.y) > 6) clearPress();
      });
      header.addEventListener("pointerup", clearPress);
      header.addEventListener("pointercancel", clearPress);
      header.addEventListener("pointerleave", clearPress);

      header.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        // The action buttons are the primary surface; right-click toggles the
        // same actions via the small menu anchored at the pointer. The virtual
        // "ungrouped" row has no buttons, so its menu is the only entry (R3).
        if (virtual) openUngroupedMiniMenu(wsId, event.clientX, event.clientY);
        else openGroupMiniMenu(wsId, group.id, event.clientX, event.clientY);
      });

      const actions = header.querySelector(".dsh-st-actions");
      if (actions) {
        actions.addEventListener("click", (event) => {
          const button = event.target.closest("button[data-action]");
          if (!button) return;
          event.stopPropagation();
          if (button.dataset.action === "subgroup") createGroup(wsId, group.id);
          else if (button.dataset.action === "rename") beginRename(wsId, group.id, false);
          else if (button.dataset.action === "delete") confirmDeleteGroup(wsId, group.id);
        });
      }

      if (!virtual) {
        header.draggable = true;
        header.addEventListener("dragstart", (event) => {
          if (editing && editing.groupId === group.id) {
            event.preventDefault();
            return;
          }
          event.stopPropagation();
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(GROUP_MIME, JSON.stringify({ workspaceId: wsId, groupId: group.id }));
          event.dataTransfer.setData("text/plain", "dsh-session-tree-group:" + group.id);
        });
      }

      header.addEventListener("dragover", (event) => {
        let types = [];
        try {
          types = Array.from(event.dataTransfer?.types || []);
        } catch {
          return;
        }
        const isGroup = types.includes(GROUP_MIME);
        const isSession = types.includes("text/plain");
        if (!isGroup && !isSession) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        header.classList.add("dsh-st-drop");
      });
      header.addEventListener("dragleave", (event) => {
        if (event.relatedTarget && header.contains(event.relatedTarget)) return;
        header.classList.remove("dsh-st-drop");
      });
      header.addEventListener("drop", (event) => {
        let types = [];
        try {
          types = Array.from(event.dataTransfer?.types || []);
        } catch {
          return;
        }
        const isGroup = types.includes(GROUP_MIME);
        const isSession = types.includes("text/plain");
        if (!isGroup && !isSession) return;
        event.preventDefault();
        event.stopPropagation();
        header.classList.remove("dsh-st-drop");
        if (isGroup) {
          let payload = null;
          try {
            payload = JSON.parse(event.dataTransfer.getData(GROUP_MIME) || "{}");
          } catch {
            payload = null;
          }
          if (!payload || typeof payload !== "object" || !payload.groupId) {
            toast(t("unsupportedDrop"));
            return;
          }
          if (payload.workspaceId !== wsId) {
            toast(t("groupCrossWorkspace"));
            return;
          }
          if (!virtual) moveGroup(wsId, payload.groupId, group.id);
          return;
        }
        const sessionId = event.dataTransfer.getData("text/plain");
        if (!sessionId || !sessionId.startsWith("session-")) {
          toast(t("unsupportedDrop"));
          return;
        }
        const sessionWorkspace = workspaceForSession(sessionId);
        if (sessionWorkspace && sessionWorkspace !== wsId) {
          toast(t("sessionCrossWorkspace"));
          return;
        }
        if (virtual) moveSession(wsId, sessionId, null);
        else moveSession(wsId, sessionId, group.id);
      });

      return header;
    }

    function installSessionRowDrag(row, wsId) {
      if (!row || typeof row.addEventListener !== "function") return;
      if (sessionDragBound.has(row)) return;
      sessionDragBound.add(row);
      const sessionId = sessionIdOf(row);
      if (!sessionId) return;
      const clearIndicator = () => {
        row.classList.remove("dsh-st-insert-before");
        row.classList.remove("dsh-st-insert-after");
      };
      row.addEventListener("dragstart", () => {
        if (editing && editing.wsId === wsId) return;
        // Do not preventDefault and do not stop propagation: the official row
        // handler still publishes `text/plain = sessionId`. Our own MIME only
        // tells the row drop handlers which gesture this is.
        dragSessionState = { wsId, sessionId };
      });
      row.addEventListener("dragstart", (event) => {
        try {
          if (event && event.dataTransfer) {
            event.dataTransfer.setData(SESSION_MIME, JSON.stringify({ workspaceId: wsId, sessionId }));
          }
        } catch {
          /* some environments expose a read-only DataTransfer */
        }
      });
      row.addEventListener("dragover", (event) => {
        const source = dragSessionState;
        if (!source || source.wsId !== wsId || source.sessionId === sessionId) return;
        let types = [];
        try {
          types = Array.from(event.dataTransfer?.types || []);
        } catch {
          return;
        }
        if (!types.includes(SESSION_MIME)) return;
        const ws = getWorkspace(wsId, false);
        if (!ws) return;
        const targetBucket = groupIdOf(ws, sessionId) ?? UNGROUPED;
        const sourceBucket = groupIdOf(ws, source.sessionId) ?? UNGROUPED;
        // Reordering is in-group only; other groups / workspaces keep the
        // existing grouping drop targets.
        if (targetBucket !== sourceBucket) return;
        const rect = typeof row.getBoundingClientRect === "function" ? row.getBoundingClientRect() : null;
        let after = true;
        if (rect && typeof event.clientY === "number" && rect.height > 0) {
          after = event.clientY > rect.top + rect.height / 2;
        }
        clearIndicator();
        row.classList.add(after ? "dsh-st-insert-after" : "dsh-st-insert-before");
        row.dataset.dshStInsertAfter = after ? "1" : "0";
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      });
      row.addEventListener("dragleave", clearIndicator);
      row.addEventListener("drop", (event) => {
        const source = dragSessionState;
        const after = row.dataset.dshStInsertAfter !== "0";
        clearIndicator();
        delete row.dataset.dshStInsertAfter;
        if (!source || source.wsId !== wsId || source.sessionId === sessionId) return;
        const ws = getWorkspace(wsId, false);
        if (!ws) return;
        const targetBucket = groupIdOf(ws, sessionId) ?? UNGROUPED;
        const sourceBucket = groupIdOf(ws, source.sessionId) ?? UNGROUPED;
        if (targetBucket !== sourceBucket) return;
        event.preventDefault();
        event.stopPropagation();
        dragSessionState = null;
        reorderSessionTo(wsId, source.sessionId, sessionId, after);
      });
      row.addEventListener("dragend", () => {
        clearIndicator();
        delete row.dataset.dshStInsertAfter;
        dragSessionState = null;
      });
    }

    /**
     * Move `sourceId` next to `targetId` inside their shared bucket and
     * renumber the whole bucket 0..n-1 (R2, relies on the B1 full-membership
     * ordering so hidden sessions never keep stale duplicates).
     */
    async function reorderSessionTo(wsId, sourceId, targetId, after) {
      const ws = getWorkspace(wsId, false);
      if (!ws || sourceId === targetId) return false;
      const groupId = groupIdOf(ws, targetId) ?? UNGROUPED;
      try {
        return await withHistoryAsync("orderSessions", async () => {
          const value = await sendUiCommand("session.order", {
            workspaceId: wsId,
            sessionId: sourceId,
            groupId: groupId === UNGROUPED ? null : groupId,
            position: (after ? "after:" : "before:") + targetId,
          });
          scheduleApply();
          if (value.changed === false) return false;
          toast(t("sessionOrderChanged"));
          return true;
        });
      } catch {
        return false;
      }
    }

    function renderRenameInput(header, nameEl, draft) {

      let input = nameEl.querySelector("input");
      if (!input) {
        nameEl.textContent = "";
        input = document.createElement("input");
        input.className = "dsh-st-input";
        input.type = "text";
        input.maxLength = 80;
        input.value = draft.draft;
        input.setAttribute("aria-label", t("nameLabel"));
        input.addEventListener("input", () => {
          draft.draft = input.value;
        });
        input.addEventListener("click", (event) => event.stopPropagation());
        input.addEventListener("dblclick", (event) => event.stopPropagation());
        input.addEventListener("keydown", (event) => {
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            commitRename();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancelRename();
          }
        });
        input.addEventListener("blur", () => {
          // Only Enter commits: a click elsewhere must not rename (or create)
          // a group silently. Treat blur as cancel instead.
          if (editing === draft) cancelRename();
        });
        nameEl.append(input);
        requestAnimationFrame(() => {
          if (input.isConnected) {
            input.focus();
            input.select();
          }
        });
      } else if (input.value !== draft.draft) {
        input.value = draft.draft;
      }
    }

    function escapeAttr(value) {
      return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    }

    // ---------------------------------------------------------------------
    // Apply layout
    // ---------------------------------------------------------------------

    function scheduleApply() {
      if (disposed || scheduled) return;
      scheduled = true;
      const run = () => {
        scheduled = false;
        applyNow();
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
      else setTimeout(run, 16);
    }

    function applyNow() {
      if (disposed) return;
      if (applying) {
        // A mutation arrived while the previous pass was still applying. Do
        // not drop it: run one more pass after the current one settles.
        applyQueued = true;
        return;
      }
      applying = true;
      try {
        attachObserverTarget();
        const live = new Set();
        for (const header of workspaceHeaders()) {
          const section = sectionForHeader(header);
          if (!section) continue;
          const wsId = headerWorkspaceId(header);
          if (!wsId) continue;
          live.add(section);
          decorateSection(header, section, wsId);
        }
        for (const [section, ui] of Array.from(sectionUis.entries())) {
          if (live.has(section) && section.isConnected) continue;
          disposeSectionUi(section, ui);
        }
        if (editing) {
          const ui = sectionUis.get(document.querySelector('[data-dsh-st-ws="' + cssEscape(editing.wsId) + '"]'));
          const header = ui && ui.headers.get(editing.groupId);
          if (!header || !header.isConnected) editing = null;
        }
      } finally {
        applying = false;
        if (applyQueued) {
          applyQueued = false;
          scheduleApply();
        }
      }
    }

    function decorateSection(header, section, wsId) {
      const expanded = header.getAttribute("aria-expanded") !== "false";
      const rows = sessionRowsInSection(section);
      const ui = ensureSectionUi(section, wsId);
      const ws = getWorkspace(wsId, false);
      const hasGroups = !!ws && ws.groups.length > 0;
      const headerWrapper = wrapperOf(header);

      headerWrapper.style.order = "0";
      for (const child of Array.from(section.children)) {
        if (child === headerWrapper || child === ui.container) continue;
        if (child.getAttribute("role") === "group") {
          child.style.order = "1";
          continue;
        }
        if (child.querySelector?.('[data-row-key^="overflow:"]')) {
          child.style.order = String(OVERFLOW_ORDER);
          continue;
        }
        if (child.querySelector?.('[data-row-key^="session:"]')) continue;
        child.style.order = "5";
      }

      if (!expanded) {
        resetSection(ui);
        return;
      }

      ui.container.style.display = "contents";

      if (!hasGroups) {
        if (ui.container.childElementCount > 0) ui.container.replaceChildren();
        ui.headers.clear();
        ui.tempDropEl = null;
        // R14: with no groups, the workspace shows a hover entry to create one.
        ui.newGroupButton = createNewGroupButton(wsId);
        ui.container.append(ui.newGroupButton);
        for (const row of rows) resetRow(row);
        const overflow = overflowInSection(section);
        if (overflow) wrapperOf(overflow).style.order = String(OVERFLOW_ORDER);
        return;
      }
      if (ui.newGroupButton) {
        if (typeof ui.newGroupButton.remove === "function") ui.newGroupButton.remove();
        ui.newGroupButton = null;
      }

      const { plan, seen } = buildPlan(ws, rows);
      // R8: keep exactly one roving tab stop in this workspace tree.
      const groupItems = plan.filter((item) => item.type === "group");
      const rovingValid =
        rovingFocus && rovingFocus.wsId === wsId && groupItems.some((item) => item.group.id === rovingFocus.groupId);
      if (rovingValid) ui.activeRoving = rovingFocus.groupId;
      else if (!ui.activeRoving || !groupItems.some((item) => item.group.id === ui.activeRoving)) {
        ui.activeRoving = groupItems.length ? groupItems[0].group.id : null;
      }
      let order = 10;
      for (const item of plan) {
        item.order = order++;
        if (item.type === "group") {
          ensureGroupHeader(ui, wsId, item);
        } else {
          const row = item.row;
          const wrapper = wrapperOf(row);
          wrapper.style.order = String(item.order);
          wrapper.classList.remove("dsh-st-hidden");
          delete wrapper.dataset.dshStHidden;
          row.dataset.dshStDepth = String(item.depth);
          row.style.setProperty("--dsh-st-indent", INDENT_BASE + item.depth * INDENT_STEP + "px");
          row.classList.remove("dsh-st-hidden");
          delete row.dataset.dshStHidden;
          installSessionRowDrag(row, wsId);
        }
      }

      const planGroupIds = new Set(plan.filter((item) => item.type === "group").map((item) => item.group.id));
      for (const [groupId, groupHeader] of Array.from(ui.headers.entries())) {
        if (planGroupIds.has(groupId)) continue;
        groupHeader.remove();
        ui.headers.delete(groupId);
      }

      for (const row of rows) {
        const id = sessionIdOf(row);
        if (!id || seen.has(id)) continue;
        const wrapper = wrapperOf(row);
        wrapper.classList.add("dsh-st-hidden");
        wrapper.dataset.dshStHidden = "1";
      }

      const overflow = overflowInSection(section);
      if (overflow) {
        wrapperOf(overflow).style.order = String(OVERFLOW_ORDER);
        // The native "show more" row often appears after our first attempt;
        // retry whenever a grouped workspace still has hidden sessions.
        maybeExpandAll(wsId);
        // rc.5 can nest the overflow row in a different section wrapper; use
        // the sidebar-wide fallback as well.
        expandGroupedOverflows();
      }
    }

    function disposeSectionUi(section, ui) {
      for (const unsubscribe of ui.listeners) {
        try {
          unsubscribe();
        } catch {
          /* ignore */
        }
      }
      ui.container.remove();
      for (const row of sessionRowsInSection(section)) resetRow(row);
      const overflow = overflowInSection(section);
      if (overflow) resetRow(overflow);
      const header = headerInSection(section);
      if (header) {
        wrapperOf(header).style.removeProperty("order");
        header.style.removeProperty("order");
      }
      for (const child of Array.from(section.children)) {
        if (child === header) continue;
        if (child.getAttribute("role") === "group") child.style.removeProperty("order");
      }
      section.removeAttribute("data-dsh-st-section");
      section.removeAttribute("data-dsh-st-ws");
      sectionUis.delete(section);
      if (editing && editing.wsId === ui.wsId) editing = null;
    }

    // ---------------------------------------------------------------------
    // Group mutations
    // ---------------------------------------------------------------------

    async function createGroup(wsId, parentId, options) {
      const opts = options || {};
      const existing = getWorkspace(wsId, false);
      if (!existing) {
        if (!hostMode) {
          try {
            await sendUiCommand("group.create", { workspaceId: wsId });
          } catch {
            /* reported */
          }
          return;
        }
      }
      // A new group and its rename commit form one undo unit; commitRename or
      // cancelRename closes it.
      openHistoryTxn(PENDING_RENAME_LABEL);
      ensureWorkspaceExpanded(wsId);
      const resolvedParent = parentId && existing && findGroup(existing, parentId) ? parentId : null;
      try {
        const value = await sendUiCommand("group.create", {
          workspaceId: wsId,
          parentId: resolvedParent,
          assignSessionId: opts.assignSessionId,
        });
        const group = value.result && value.result.group;
        if (!group) {
          finishHistoryTxn();
          return;
        }
        editing = { wsId, groupId: group.id, draft: group.name, isNew: true };
        scheduleApply();
        if (!opts.silent) maybeExpandAll(wsId);
        return group;
      } catch {
        finishHistoryTxn();
        return undefined;
      }
    }

    async function createSession(wsId, groupId) {
      const sessions = getService("sessions");
      if (!sessions || typeof sessions.create !== "function") {
        toast(t("sessionCreateFailed"));
        return;
      }
      try {
        ensureWorkspaceExpanded(wsId);
        const sessionId = await sessions.create({ workspaceId: wsId });
        if (!sessionId) throw new Error("session create returned no id");

        // R3: "new session in the ungrouped bucket" must stay ungrouped.
        if (groupId && groupId !== UNGROUPED) {
          const ws = getWorkspace(wsId, false);
          const group = findGroup(ws, groupId);
          if (ws && group) {
            try {
              await withHistoryAsync("newSession", async () => {
                await sendUiCommand("session.assign", { workspaceId: wsId, sessionId, groupId });
                scheduleApply();
              });
            } catch {
              /* the session exists; grouping failed and was reported */
            }
          }
        }

        const uiWorkspace = getService("uiWorkspace");
        if (uiWorkspace && typeof uiWorkspace.openSession === "function") {
          uiWorkspace.openSession(sessionId);
        }
      } catch (error) {
        console.warn("[" + MARK + "] could not create a session", error);
        toast(t("sessionCreateFailed"));
      }
    }

    function beginRename(wsId, groupId, isNew) {
      const ws = getWorkspace(wsId, false);
      const group = findGroup(ws, groupId);
      if (!group) return;
      editing = { wsId, groupId, draft: group.name, isNew: !!isNew };
      scheduleApply();
    }

    async function commitRename() {
      if (!editing) return;
      const draft = editing;
      editing = null;
      const ws = getWorkspace(draft.wsId, false);
      const group = findGroup(ws, draft.groupId);
      if (!group) {
        finishHistoryTxn();
        scheduleApply();
        return;
      }
      const name = String(draft.draft || "").trim();
      if (!name) {
        toast(t("nameRequired"));
        if (draft.isNew) {
          try {
            await removeGroupSilent(draft.wsId, draft.groupId);
          } catch {
            /* reported */
          }
        }
        scheduleApply();
        finishHistoryTxn();
        return;
      }
      const previousName = group.name;
      try {
        await sendUiCommand("group.rename", {
          workspaceId: draft.wsId,
          groupId: draft.groupId,
          name,
        });
        const updated = findGroup(getWorkspace(draft.wsId, false), draft.groupId);
        scheduleApply();
        if (updated && updated.name !== previousName) toast(t("groupRenamed"));
      } catch {
        /* Host failure keeps the old name */
        scheduleApply();
      } finally {
        finishHistoryTxn();
      }
    }

    async function cancelRename() {
      if (!editing) return;
      const draft = editing;
      editing = null;
      if (draft.isNew) {
        try {
          await removeGroupSilent(draft.wsId, draft.groupId);
        } catch {
          /* reported */
        }
      }
      scheduleApply();
      finishHistoryTxn();
    }

    async function toggleGroup(wsId, groupId) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      const group = groupId === UNGROUPED ? undefined : findGroup(ws, groupId);
      if (groupId !== UNGROUPED && !group) return;
      const wasCollapsed = groupId === UNGROUPED ? ws.ungroupedCollapsed === true : group.collapsed === true;
      try {
        await withHistoryAsync(wasCollapsed ? "expand" : "collapse", async () => {
          await sendUiCommand("groups.setCollapsed", {
            workspaceId: wsId,
            groupId: groupId === UNGROUPED ? null : groupId,
            collapsed: !wasCollapsed,
          });
          scheduleApply();
        });
      } catch {
        /* reported */
      }
    }

    async function removeGroupSilent(wsId, groupId) {
      const ws = getWorkspace(wsId, false);
      const group = findGroup(ws, groupId);
      if (!ws || !group) return;
      const value = await sendUiCommand(
        "group.delete",
        { workspaceId: wsId, groupId },
        { silent: true },
      );
      if (value.changed !== false) {
        const remaining = getWorkspace(wsId, false);
        if (!remaining || remaining.groups.length === 0) {
          expandedAttempted.delete(wsId);
          expandAttempts.delete(wsId);
        }
      }
    }

    function confirmDeleteGroup(wsId, groupId) {
      const ws = getWorkspace(wsId, false);
      const group = findGroup(ws, groupId);
      if (!group) return;
      openConfirm({
        title: t("deleteTitle"),
        message: t("deleteMessage", { name: group.name }),
        confirmText: t("delete"),
        danger: true,
        onConfirm: async () => {
          try {
            await withHistoryAsync("deleteGroup", async () => {
              await removeGroupSilent(wsId, groupId);
              scheduleApply();
              toast(t("groupDeleted", { name: group.name }));
            });
          } catch {
            /* reported */
          }
        },
      });
    }

    /** Apply a colour/icon patch to one group (R6). */
    async function setGroupAppearance(wsId, groupId, patch) {
      const ws = getWorkspace(wsId, false);
      const group = findGroup(ws, groupId);
      if (!ws || !group || !patch) return;
      const args = { workspaceId: wsId, groupId };
      if (patch.color !== undefined) {
        if (patch.color === null) args.color = null;
        else if (GROUP_COLORS.includes(patch.color)) args.color = patch.color;
      }
      if (patch.icon !== undefined) {
        if (patch.icon === null) args.icon = null;
        else if (GROUP_ICONS.includes(patch.icon)) args.icon = patch.icon;
      }
      try {
        await withHistoryAsync("appearance", async () => {
          await sendUiCommand("group.update", args);
          scheduleApply();
          toast(t("appearanceChanged"));
        });
      } catch {
        /* reported */
      }
    }

    async function moveGroup(wsId, groupId, newParentId) {
      return withHistoryAsync("moveGroup", async () => {
        try {
          await sendUiCommand("group.move", { workspaceId: wsId, groupId, parentId: newParentId ?? null });
          scheduleApply();
          toast(t("groupMoved"));
          return true;
        } catch {
          return false;
        }
      });
    }

    async function moveGroupOrder(wsId, groupId, action) {
      return moveGroupOrderCore(wsId, groupId, action);
    }

    async function moveGroupOrderCore(wsId, groupId, action) {
      const ws = getWorkspace(wsId, false);
      const group = findGroup(ws, groupId);
      if (!ws || !group) return;
      try {
        return await withHistoryAsync("orderGroups", async () => {
          const value = await sendUiCommand("group.reorder", { workspaceId: wsId, groupId, action });
          scheduleApply();
          if (value.result && value.result.index !== undefined && value.changed !== false) {
            toast(t("groupOrderChanged"));
          }
          return true;
        });
      } catch {
        return false;
      }
    }

    async function sortGroupsByName(wsId, parentId) {
      return sortGroupsByNameCore(wsId, parentId);
    }

    async function sortGroupsByNameCore(wsId, parentId) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      try {
        return await withHistoryAsync("orderGroups", async () => {
          await sendUiCommand("group.sort", { workspaceId: wsId, parentId: parentId ?? null });
          scheduleApply();
          toast(t("groupOrderChanged"));
          return true;
        });
      } catch {
        return false;
      }
    }

    async function moveSession(wsId, sessionId, groupId) {
      return moveSessionCore(wsId, sessionId, groupId);
    }

    async function moveSessionCore(wsId, sessionId, groupId) {
      const ws = getWorkspace(wsId, false);
      if (!ws || !sessionId) return;
      const targetGroup = groupId ? findGroup(ws, groupId) : undefined;
      if (groupId && !targetGroup) return;
      try {
        return await withHistoryAsync("moveSession", async () => {
          // UI moves append to the target and expand it/its ancestors; Host keeps
          // stored collapsed preferences authoritative for Agent moves.
          await sendUiCommand("session.assign", {
            workspaceId: wsId,
            sessionId,
            groupId: groupId || null,
          });
          scheduleApply();
          const target = groupId ? findGroup(getWorkspace(wsId, false), groupId) : undefined;
          toast(target ? t("sessionMovedTo", { name: target.name }) : t("sessionMovedOut"));
          return true;
        });
      } catch {
        return false;
      }
    }

    async function setAllGroupsCollapsed(wsId, collapsed) {
      return setAllGroupsCollapsedCore(wsId, collapsed);
    }

    async function setAllGroupsCollapsedCore(wsId, collapsed) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      try {
        return await withHistoryAsync(collapsed ? "collapse" : "expand", async () => {
          await sendUiCommand("groups.setAllCollapsed", { workspaceId: wsId, collapsed });
          scheduleApply();
          return true;
        });
      } catch {
        return false;
      }
    }

    function ensureWorkspaceExpanded(wsId) {
      const section = findSectionByWorkspace(wsId);
      if (!section) return;
      const header = headerInSection(section);
      if (header && header.getAttribute("aria-expanded") === "false") header.click();
    }

    function maybeExpandAll(wsId) {
      if (expandedAttempted.has(wsId) || expanding.has(wsId)) return;
      const ws = getWorkspace(wsId, false);
      const policy = autoExpandPolicy(ws);
      if (policy === "never") {
        // R7: never auto-expand, but say once that sessions are out of sight.
        if (!autoExpandWarned.has(wsId) && hasHiddenGroupedSessions(wsId)) {
          autoExpandWarned.add(wsId);
          toast(t("autoExpandNeverHint"));
        }
        return;
      }
      if (policy === "groupedOnly" && !hasHiddenGroupedSessions(wsId)) return;
      if ((expandAttempts.get(wsId) || 0) >= EXPAND_ATTEMPT_LIMIT) {
        console.warn(
          "[" + MARK + "] giving up auto-expanding workspace after " + EXPAND_ATTEMPT_LIMIT + " attempts",
          wsId,
        );
        return;
      }
      const section = findSectionByWorkspace(wsId);
      if (!section) return;
      const header = headerInSection(section);
      if (!header || header.getAttribute("aria-expanded") === "false") return;
      // Do not mark the workspace as attempted before the native "show more"
      // row exists. On a cold start it often appears after the first apply; if
      // we marked it now, the later decorate pass would be ignored and the
      // grouped sessions would stay hidden until a manual click.
      const overflow = overflowInSection(section);
      if (!overflow) return;
      // The native "show more" button is a toggle: when everything is
      // visible its aria-expanded is "true" and clicking it would collapse
      // the list back to the base watermark. Only expand while it is false.
      if (overflow.getAttribute("aria-expanded") === "true") return;
      expandedAttempted.add(wsId);
      expandAttempts.set(wsId, (expandAttempts.get(wsId) || 0) + 1);
      setTimeout(async () => {
        const clicked = await expandAllSessions(wsId, true);
        // The overflow row may disappear and reappear as React re-renders the
        // list. Keep the workspace retryable when nothing was clicked, and
        // retry once more when a partial expansion left an overflow behind.
        if (clicked === 0) {
          expandedAttempted.delete(wsId);
          return;
        }
        setTimeout(() => {
          const current = findSectionByWorkspace(wsId);
          const next = current ? overflowInSection(current) : undefined;
          if (next && next.getAttribute("aria-expanded") !== "true") {
            if ((expandAttempts.get(wsId) || 0) >= EXPAND_ATTEMPT_LIMIT) {
              console.warn(
                "[" + MARK + "] giving up auto-expanding workspace after " + EXPAND_ATTEMPT_LIMIT + " attempts",
                wsId,
              );
              return;
            }
            expandedAttempted.delete(wsId);
            maybeExpandAll(wsId);
          }
        }, 300);
      }, 120);
    }

    async function expandAllSessions(wsId, silent) {
      if (expanding.has(wsId)) return 0;
      expanding.add(wsId);
      let clicked = 0;
      try {
        for (let index = 0; index < 60; index++) {
          const section = findSectionByWorkspace(wsId);
          if (!section) {
            // React may briefly replace the workspace section while the
            // watermark update is committed; wait for the next render instead
            // of giving up with an overflow still present.
            await delay(80);
            continue;
          }
          const overflow = overflowInSection(section);
          if (!overflow) break;
          // The native button toggles: "true" means all sessions are already
          // visible and another click would collapse them. Stop instead of
          // fighting the native list.
          if (overflow.getAttribute("aria-expanded") === "true") break;
          overflow.click();
          clicked += 1;
          await delay(70);
        }
        if (clicked > 0 && !silent) toast(t("shownAll"));
      } finally {
        expanding.delete(wsId);
      }
      return clicked;
    }

    /** Auto-expand policy of a workspace (R7); missing means "always". */
    function autoExpandPolicy(ws) {
      const value = ws ? ws.autoExpand : undefined;
      return AUTO_EXPAND_MODES.includes(value) ? value : "always";
    }

    async function setAutoExpand(wsId, mode) {
      if (!AUTO_EXPAND_MODES.includes(mode)) return;
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      if (autoExpandPolicy(ws) === mode) return;
      try {
        await withHistoryAsync("autoExpand", async () => {
          await sendUiCommand("workspace.set", {
            workspaceId: wsId,
            autoExpand: mode === "always" ? null : mode,
          });
          expandedAttempted.delete(wsId);
          expandAttempts.delete(wsId);
          autoExpandWarned.delete(wsId);
          scheduleApply();
          toast(t("autoExpandChanged"));
        });
        maybeExpandAll(wsId);
      } catch {
        /* reported */
      }
    }

    /** True when at least one grouped session is not rendered (watermark). */
    function hasHiddenGroupedSessions(wsId) {
      const ws = getWorkspace(wsId, false);
      const section = findSectionByWorkspace(wsId);
      if (!ws || !section) return false;
      const rendered = new Set(sessionRowsInSection(section).map((row) => sessionIdOf(row)));
      for (const sessionId of Object.keys(ws.assignments)) {
        if (!findGroup(ws, ws.assignments[sessionId])) continue;
        if (!rendered.has(sessionId)) return true;
      }
      return false;
    }

    function workspaceIdForOverflow(button) {
      let node = button;
      for (let depth = 0; node && depth < 8; depth++) {
        let key = null;
        try {
          key = typeof node.getAttribute === "function" ? node.getAttribute("data-row-key") : null;
        } catch {
          key = null;
        }
        if (key && key.startsWith("workspace:")) return key.slice("workspace:".length);
        node = node.parentElement;
      }
      return null;
    }

    /**
     * DSH 0.2.2-rc.5 nests workspace sections and may render the native
     * overflow button outside the section's direct children. Scan the sidebar
     * as a fallback, but only expand workspaces that actually have groups.
     */
    function expandGroupedOverflows(round = 0) {
      let clicked = 0;
      for (const button of document.querySelectorAll('[data-row-key^="overflow:"]')) {
        if (button.getAttribute("aria-expanded") === "true") continue;
        let wsId = null;
        const section = typeof button.closest === "function" ? button.closest("[data-dsh-st-section]") : null;
        if (section) {
          const header = headerInSection(section);
          wsId = header ? headerWorkspaceId(header) : null;
        }
        if (!wsId) wsId = workspaceIdForOverflow(button);
        if (!wsId || !state.workspaces[wsId]?.groups?.length) continue;
        button.click();
        clicked += 1;
      }
      if (clicked > 0 && round < 6) {
        setTimeout(() => {
          if (!disposed) expandGroupedOverflows(round + 1);
        }, 250);
      }
      return clicked;
    }

    // ---------------------------------------------------------------------
    // Context menu contributions
    // ---------------------------------------------------------------------

    function workspaceForSession(sessionId) {
      try {
        const row = document.querySelector('[data-row-key="session:' + cssEscape(sessionId) + '"]');
        if (row) {
          const section = row.closest("[data-dsh-st-section]") || sectionForElement(row);
          const wsId = section && section.getAttribute("data-dsh-st-ws");
          if (wsId) return wsId;
          const header = section && headerInSection(section);
          if (header) return headerWorkspaceId(header);
        }
      } catch {
        /* CSS.escape may be unavailable */
      }
      try {
        const workspacesService = getService("workspaces");
        const items = workspacesService?.list?.getSnapshot?.()?.items || [];
        // Authoritative ownership, independent of whether the row is rendered.
        const owner = items.find(
          (workspace) => Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId),
        );
        if (owner && owner.workspaceId) return owner.workspaceId;

        const sessionsService = getService("sessions");
        const session = sessionsService?.list?.getSnapshot?.()?.byId?.[sessionId];
        const cwd = session?.cwd;
        if (cwd) {
          const target = normalizePath(cwd);
          const match = items.find((workspace) => normalizePath(workspace.path) === target);
          if (match) return match.workspaceId;
        }
      } catch {
        /* optional service */
      }
      return undefined;
    }

    function nextSessionOrder(ws, groupId) {
      let max = -1;
      if (!ws || !ws.assignments) return 0;
      for (const [sessionId, assigned] of Object.entries(ws.assignments)) {
        if (assigned !== groupId) continue;
        const order = ws.sessionOrder ? ws.sessionOrder[sessionId] : undefined;
        if (Number.isFinite(order)) max = Math.max(max, order);
      }
      return max + 1;
    }

    function normalizeGroupOrder(wsId, groupId) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      ws.sessionOrder = ws.sessionOrder || {};
      const members = orderedGroupMembers(wsId, groupId);
      members.forEach((sessionId, index) => {
        ws.sessionOrder[sessionId] = index;
      });
    }

    /** Native workspace order of sessions, used when a group has no custom order. */
    function nativeSessionOrder(wsId) {
      const order = new Map();
      try {
        const workspacesService = getService("workspaces");
        const items = workspacesService?.list?.getSnapshot?.()?.items || [];
        const workspace = items.find((candidate) => candidate && candidate.workspaceId === wsId);
        const ids = workspace && Array.isArray(workspace.sessionIds) ? workspace.sessionIds : [];
        ids.forEach((sessionId, index) => {
          if (typeof sessionId === "string" && !order.has(sessionId)) order.set(sessionId, index);
        });
      } catch {
        /* optional service */
      }
      return order;
    }

    /**
     * All members of a group from `ws.assignments` (not just rendered DOM
     * rows), ordered by custom sessionOrder and then by the workspace's native
     * session order. Hidden-behind-watermark sessions must take part in
     * renumbering, otherwise visible rows would overwrite their numbers.
     *
     * `UNGROUPED` addresses sessions outside every group (R3): their order
     * lives in the same `sessionOrder` map, so the bucket is sortable just like
     * a real group.
     */
    function orderedGroupMembers(wsId, groupId) {
      const ws = getWorkspace(wsId, false);
      if (!ws || !ws.assignments) return [];
      const wantUngrouped = groupId === UNGROUPED || groupId === undefined;
      const nativeOrder = nativeSessionOrder(wsId);
      const candidates = new Set();
      for (const sessionId of Object.keys(ws.assignments)) candidates.add(sessionId);
      for (const sessionId of Object.keys(ws.sessionOrder || {})) candidates.add(sessionId);
      for (const sessionId of nativeOrder.keys()) candidates.add(sessionId);
      const members = [];
      let insertion = 0;
      for (const sessionId of candidates) {
        const assigned = groupIdOf(ws, sessionId);
        if (wantUngrouped ? assigned !== undefined : assigned !== groupId) continue;
        members.push({
          id: sessionId,
          order: ws.sessionOrder ? ws.sessionOrder[sessionId] : undefined,
          native: nativeOrder.has(sessionId) ? nativeOrder.get(sessionId) : Infinity,
          insertion: insertion++,
        });
      }
      members.sort((a, b) => {
        const aOrdered = Number.isFinite(a.order);
        const bOrdered = Number.isFinite(b.order);
        if (aOrdered && bOrdered && a.order !== b.order) return a.order - b.order;
        if (aOrdered !== bOrdered) return aOrdered ? -1 : 1;
        if (a.native !== b.native) return a.native - b.native;
        return a.insertion - b.insertion;
      });
      return members.map((member) => member.id);
    }

    /** Assignment of a session, ignoring references to deleted groups. */
    function groupIdOf(ws, sessionId) {
      const assigned = ws && ws.assignments ? ws.assignments[sessionId] : undefined;
      if (!assigned) return undefined;
      return findGroup(ws, assigned) ? assigned : undefined;
    }

    function sessionOrderInfo(wsId, sessionId) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return null;
      const groupId = groupIdOf(ws, sessionId) ?? UNGROUPED;
      const members = orderedGroupMembers(wsId, groupId);
      let index = members.indexOf(sessionId);
      if (index < 0) {
        // Degraded mode (no workspaces service): an ungrouped session that was
        // never ordered is not a known candidate yet. Treat it as the last
        // member so the first sort still works.
        if (groupId !== UNGROUPED) return null;
        members.push(sessionId);
        index = members.length - 1;
      }
      let custom = false;
      for (const id of members) {
        const order = ws.sessionOrder ? ws.sessionOrder[id] : undefined;
        if (Number.isFinite(order)) {
          custom = true;
          break;
        }
      }
      return { groupId, index, length: members.length, custom };
    }

    function moveSessionOrder(wsId, sessionId, action) {
      return moveSessionOrderCore(wsId, sessionId, action);
    }

    async function moveSessionOrderCore(wsId, sessionId, action) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      const info = sessionOrderInfo(wsId, sessionId);
      if (!info) return;
      try {
        return await withHistoryAsync("orderSessions", async () => {
          const value = await sendUiCommand("session.order", {
            workspaceId: wsId,
            sessionId,
            groupId: info.groupId === UNGROUPED ? null : info.groupId,
            position: action,
          });
          scheduleApply();
          if (value.changed === false) return false;
          toast(t("sessionOrderChanged"));
          return true;
        });
      } catch {
        return false;
      }
    }

    function resetGroupOrder(wsId, groupId) {
      return resetGroupOrderCore(wsId, groupId);
    }

    async function resetGroupOrderCore(wsId, groupId) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      try {
        return await withHistoryAsync("orderSessions", async () => {
          await sendUiCommand("session.resetOrder", {
            workspaceId: wsId,
            groupId: groupId === UNGROUPED ? null : groupId,
          });
          scheduleApply();
          toast(t("orderResetDone"));
          return true;
        });
      } catch {
        return false;
      }
    }

    /**
     * "Move session" submenu entries (R13). Up to 12 groups stay flat with the
     * current group pinned on top; more than that switch to one extra cascade
     * level bucketed by the group's first character, so the target is at most
     * three clicks away.
     */
    function moveSessionMenuChildren(ws, wsId, sessionId) {
      const entries = ws ? flattenGroups(ws) : [];
      const current = ws ? ws.assignments[sessionId] : undefined;
      const entry = ({ group, depth }) => ({
        id: "move:" + group.id,
        // Visual padding is not part of the platform menu API, so indentation
        // uses spaces instead of full-width characters.
        label: "  ".repeat(Math.min(depth, 6)) + group.name + (current === group.id ? " ✓" : ""),
        disabled: current === group.id,
        run: () => moveSession(wsId, sessionId, group.id),
      });
      const children = [];
      const pinned = entries.filter((item) => item.group.id === current);
      const rest = entries.filter((item) => item.group.id !== current);
      for (const item of pinned) children.push(entry(item));
      if (entries.length === 0) {
        children.push({ id: "move:empty", label: t("noGroups"), disabled: true });
      } else if (rest.length <= MOVE_MENU_FLAT_LIMIT) {
        for (const item of rest) children.push(entry(item));
      } else {
        const buckets = new Map();
        for (const item of rest) {
          const key = moveBucketKey(item.group.name);
          const list = buckets.get(key) || [];
          list.push(item);
          buckets.set(key, list);
        }
        for (const [key, list] of buckets) {
          children.push({ id: "move:bucket:" + key, label: key, children: list.map(entry) });
        }
      }
      children.push({
        id: "move:new",
        label: t("newGroupAndMove") + "…",
        separatorBefore: true,
        run: () => createGroup(wsId, null, { assignSessionId: sessionId }),
      });
      if (current !== undefined) {
        children.push({
          id: "move:none",
          label: t("removeFromGroup"),
          separatorBefore: true,
          run: () => moveSession(wsId, sessionId, null),
        });
      }
      return children;
    }

    function moveBucketKey(name) {
      const first = String(name || "").trim().charAt(0).toUpperCase();
      if (/[A-Z]/.test(first)) {
        if (first <= "F") return "A-F";
        if (first <= "M") return "G-M";
        if (first <= "S") return "N-S";
        return "T-Z";
      }
      if (/[0-9]/.test(first)) return "0-9";
      return t("moveBucketOther");
    }

    function flattenGroups(ws) {
      const result = [];
      const byParent = new Map();
      for (const group of ws.groups) {
        const parentId = group.parentId ?? null;
        const list = byParent.get(parentId) || [];
        list.push(group);
        byParent.set(parentId, list);
      }
      for (const list of byParent.values()) {
        list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
      }
      const walk = (parentId, depth) => {
        for (const group of byParent.get(parentId) || []) {
          result.push({ group, depth });
          walk(group.id, depth + 1);
        }
      };
      walk(null, 0);
      return result;
    }

    async function callHostLifecycle(method, payload) {
      if (!hostRpc) throw rpcError(null, t("hostUnavailable"));
      const result = await hostRpc.call(HOST_CHANNEL, "lifecycle", { method, payload: payload || {} });
      if (!result || result.ok !== true) throw rpcError(result, "lifecycle failed");
      return result.value && typeof result.value === "object" ? result.value : {};
    }

    function lifecycleErrorMessage(error) {
      const code = String((error && error.code) || "").replace(/^session-tree\//, "");
      const message = error && error.message ? error.message : code || "error";
      if (code === "title_too_long") return t("titleTooLong");
      if (code === "invalid_argument") return t("batchSpecInvalid");
      if (code === "session_not_found" || code === "session_not_in_workspace") return t("sessionNotFound");
      return message;
    }

    function currentSessionTitle(sessionId) {
      try {
        const sessions = getService("sessions");
        const row = sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
        return row?.title || row?.displayTitle || "";
      } catch {
        return "";
      }
    }

    function isSessionArchived(sessionId) {
      try {
        const workspaces = getService("workspaces");
        const archived = workspaces?.list?.getSnapshot?.()?.archivedSessionIds;
        if (!archived) return false;
        if (typeof archived.has === "function") return archived.has(sessionId);
        if (Array.isArray(archived)) return archived.includes(sessionId);
      } catch {
        /* optional */
      }
      return false;
    }

    function renameOneSession(sessionId) {
      const uiWorkspace = getService("uiWorkspace");
      if (!uiWorkspace || typeof uiWorkspace.requestSessionRename !== "function") {
        toast(t("sessionActionUnavailable"));
        return;
      }
      try {
        uiWorkspace.requestSessionRename(sessionId, currentSessionTitle(sessionId));
      } catch (error) {
        toast(t("sessionActionFailed", { message: lifecycleErrorMessage(error) }));
      }
    }

    async function toggleArchiveOneSession(sessionId, archived) {
      const uiWorkspace = getService("uiWorkspace");
      const method = archived ? "unarchiveSession" : "archiveSession";
      if (!uiWorkspace || typeof uiWorkspace[method] !== "function") {
        toast(t("sessionActionUnavailable"));
        return;
      }
      try {
        await uiWorkspace[method](sessionId);
      } catch (error) {
        toast(t("sessionActionFailed", { message: lifecycleErrorMessage(error) }));
      }
    }

    function openBatchRenameDialog(wsId, groupId) {
      const returnFocus = document.activeElement;
      const backdrop = document.createElement("div");
      backdrop.className = "dsh-st-backdrop";
      const dialog = document.createElement("div");
      dialog.className = "dsh-st-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      const headingId = MARK + "-batch-rename-title";
      const heading = document.createElement("h2");
      heading.className = "dsh-st-dialog-title";
      heading.id = headingId;
      const ws = getWorkspace(wsId, false);
      const group = findGroup(ws, groupId);
      heading.textContent = t("batchRenameTitle") + (group ? " · " + group.name : "");
      dialog.setAttribute("aria-labelledby", headingId);

      let mode = "affix";
      const modes = document.createElement("div");
      modes.className = "dsh-st-modes";
      const modeButtons = {};
      for (const [value, key] of [["affix", "batchModeAffix"], ["sequence", "batchModeSequence"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "dsh-st-mode";
        button.dataset.mode = value;
        button.textContent = t(key);
        button.addEventListener("click", () => {
          mode = value;
          paintMode();
          schedulePreview();
        });
        modeButtons[value] = button;
        modes.append(button);
      }

      const grid = document.createElement("div");
      grid.className = "dsh-st-form-grid";
      const makeField = (labelText) => {
        const label = document.createElement("label");
        label.className = "dsh-st-dialog-label";
        const span = document.createElement("span");
        span.style.display = "block";
        span.style.marginBottom = "4px";
        span.textContent = labelText;
        const input = document.createElement("input");
        input.type = "text";
        input.className = "dsh-st-dialog-field";
        input.autocomplete = "off";
        input.spellcheck = false;
        label.append(span, input);
        grid.append(label);
        return { label, input };
      };
      const prefixField = makeField(t("batchPrefix"));
      const suffixField = makeField(t("batchSuffix"));
      const seqRow = document.createElement("div");
      seqRow.className = "dsh-st-form-row";
      const makeRowField = (labelText, type) => {
        const label = document.createElement("label");
        label.className = "dsh-st-dialog-label";
        const span = document.createElement("span");
        span.style.display = "block";
        span.style.marginBottom = "4px";
        span.textContent = labelText;
        const input = document.createElement("input");
        input.type = type;
        input.className = "dsh-st-dialog-field";
        input.autocomplete = "off";
        label.append(span, input);
        seqRow.append(label);
        return input;
      };
      const startInput = makeRowField(t("batchStart"), "number");
      startInput.min = "0";
      startInput.step = "1";
      startInput.value = "1";
      const digitsInput = makeRowField(t("batchDigits"), "number");
      digitsInput.min = "1";
      digitsInput.max = "6";
      digitsInput.step = "1";
      digitsInput.value = "2";
      grid.append(seqRow);

      const makeCheck = (labelText) => {
        const label = document.createElement("label");
        label.className = "dsh-st-check-row";
        const input = document.createElement("input");
        input.type = "checkbox";
        const span = document.createElement("span");
        span.textContent = labelText;
        label.append(input, span);
        return { label, input };
      };
      const recursiveCheck = makeCheck(t("batchRecursive"));
      recursiveCheck.input.checked = true;
      const archivedCheck = makeCheck(t("batchIncludeArchived"));

      const previewStatus = document.createElement("p");
      previewStatus.className = "dsh-st-dialog-message";
      const previewList = document.createElement("ul");
      previewList.className = "dsh-st-preview dsh-st-batch-preview";
      const actions = document.createElement("div");
      actions.className = "dsh-st-dialog-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "dsh-st-btn";
      cancel.textContent = t("cancel");
      const ok = document.createElement("button");
      ok.type = "button";
      ok.className = "dsh-st-btn dsh-st-btn-primary";
      ok.textContent = t("batchApply");
      ok.disabled = true;
      actions.append(cancel, ok);
      dialog.append(heading, modes, grid, recursiveCheck.label, archivedCheck.label, previewStatus, previewList, actions);
      backdrop.append(dialog);

      let closed = false;
      let previewSeq = 0;
      let previewTimer = null;
      const close = (restore) => {
        if (closed) return;
        closed = true;
        previewSeq += 1;
        if (previewTimer) clearTimeout(previewTimer);
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        dialogEls = dialogEls.filter((item) => item !== backdrop);
        if (restore !== false) restoreFocus(returnFocus);
      };
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        } else if (event.key === "Tab") {
          trapTabKey(dialog, event);
        }
      };
      const paintMode = () => {
        modeButtons.affix.setAttribute("aria-pressed", mode === "affix" ? "true" : "false");
        modeButtons.sequence.setAttribute("aria-pressed", mode === "sequence" ? "true" : "false");
        suffixField.label.hidden = mode !== "affix";
        seqRow.hidden = mode !== "sequence";
      };
      const readSpec = () => {
        const prefix = prefixField.input.value;
        const suffix = suffixField.input.value;
        if (mode === "affix") {
          if (!prefix.trim() && !suffix.trim()) return null;
          return { mode, prefix, suffix, recursive: recursiveCheck.input.checked, includeArchived: archivedCheck.input.checked };
        }
        if (!prefix.trim()) return null;
        const start = startInput.value.trim() === "" ? 1 : Number(startInput.value);
        const digits = digitsInput.value.trim() === "" ? 2 : Number(digitsInput.value);
        return { mode, prefix, start, digits, recursive: recursiveCheck.input.checked, includeArchived: archivedCheck.input.checked };
      };
      const refreshPreview = async () => {
        const current = ++previewSeq;
        ok.disabled = true;
        previewList.replaceChildren();
        const spec = readSpec();
        if (!spec) {
          previewStatus.textContent = t("batchPreviewEmpty");
          return;
        }
        previewStatus.textContent = t("batchPreviewBusy");
        try {
          const value = await callHostLifecycle("group.batchRename", {
            workspace: wsId,
            group: groupId,
            ...spec,
            apply: false,
          });
          if (closed || current !== previewSeq) return;
          const rows = Array.isArray(value.rows) ? value.rows : [];
          if (!value.valid) {
            previewStatus.textContent = t("batchPreviewErrors", { errors: value.errors || 0 });
            for (const row of rows.filter((item) => item.status === "error").slice(0, 30)) {
              const li = document.createElement("li");
              li.className = "dsh-st-preview-item";
              li.textContent = (row.oldTitle || row.sessionId) + " → " + (row.newTitle || "∅") + " (" + (row.error?.message || "error") + ")";
              previewList.append(li);
            }
            return;
          }
          previewStatus.textContent = t("batchPreviewCount", {
            changes: value.changes || 0,
            total: value.total || 0,
            skipped: value.skipped || 0,
          });
          ok.disabled = (value.changes || 0) === 0;
          for (const row of rows.filter((item) => item.status === "rename").slice(0, 50)) {
            const li = document.createElement("li");
            li.className = "dsh-st-preview-item";
            li.textContent = (row.oldTitle || row.sessionId || "") + " → " + row.newTitle;
            previewList.append(li);
          }
        } catch (error) {
          if (closed || current !== previewSeq) return;
          previewStatus.textContent = t("batchPreviewError", { message: lifecycleErrorMessage(error) });
          ok.disabled = true;
        }
      };
      const schedulePreview = () => {
        if (previewTimer) clearTimeout(previewTimer);
        previewTimer = setTimeout(() => void refreshPreview(), 220);
      };
      for (const field of [prefixField.input, suffixField.input, startInput, digitsInput]) field.addEventListener("input", schedulePreview);
      recursiveCheck.input.addEventListener("change", schedulePreview);
      archivedCheck.input.addEventListener("change", schedulePreview);
      cancel.addEventListener("click", () => close());
      ok.addEventListener("click", async () => {
        if (ok.disabled) return;
        const spec = readSpec();
        if (!spec) return;
        ok.disabled = true;
        ok.textContent = t("batchApplying");
        try {
          const value = await callHostLifecycle("group.batchRename", {
            workspace: wsId,
            group: groupId,
            ...spec,
            apply: true,
          });
          if (value.applied === false) {
            ok.disabled = false;
            ok.textContent = t("batchApply");
            void refreshPreview();
            return;
          }
          const failed = Array.isArray(value.failures) ? value.failures.length : 0;
          const changedCount = Array.isArray(value.renamed) ? value.renamed.length : 0;
          if (failed > 0) toast(t("batchPartial", { done: changedCount, failed }));
          else toast(t("batchRenamed", { n: changedCount }));
          close();
        } catch (error) {
          ok.disabled = false;
          ok.textContent = t("batchApply");
          toast(t("batchApplyFailed", { message: lifecycleErrorMessage(error) }));
        }
      });
      backdrop.addEventListener("mousedown", (event) => {
        if (event.target === backdrop) close();
      });
      document.addEventListener("keydown", onKey, true);
      document.body.append(backdrop);
      dialogEls.push(backdrop);
      paintMode();
      requestAnimationFrame(() => prefixField.input.focus());
      void refreshPreview();
    }

    async function applyBatchArchive(wsId, groupId, op, stopActivity) {
      const method = op === "archive" ? "group.batchArchive" : "group.batchUnarchive";
      try {
        const value = await callHostLifecycle(method, { workspace: wsId, group: groupId, recursive: true, apply: true, ...(op === "archive" ? { stopActivity } : {}) });
        const done = Array.isArray(value.done) ? value.done.length : 0;
        const failed = Array.isArray(value.failed) ? value.failed.length : 0;
        const doneKey = op === "archive" ? "batchArchiveDone" : "batchUnarchiveDone";
        const partialKey = op === "archive" ? "batchArchivePartial" : "batchUnarchivePartial";
        if (failed > 0) toast(t(partialKey, { done, failed }));
        else toast(t(doneKey, { n: done }));
      } catch (error) {
        toast(t(op === "archive" ? "batchArchiveFailed" : "batchUnarchiveFailed", { message: lifecycleErrorMessage(error) }));
      }
    }

    async function runBatchArchive(wsId, groupId, op) {
      const previewMethod = op === "archive" ? "group.batchArchive" : "group.batchUnarchive";
      try {
        const value = await callHostLifecycle(previewMethod, { workspace: wsId, group: groupId, recursive: true, apply: false });
        const targets = Array.isArray(value.targets) ? value.targets : [];
        if (!value.valid || targets.length === 0) {
          toast(t(op === "archive" ? "batchArchiveNothing" : "batchUnarchiveNothing"));
          return;
        }
        const n = targets.length;
        const name = value.group && value.group.name ? value.group.name : "";
        if (op === "archive") {
          const active = Array.isArray(value.active) ? value.active : [];
          if (active.length > 0) {
            openConfirm({
              title: t("batchArchiveActiveTitle"),
              message: t("batchArchiveActiveMessage", { n: active.length, list: active.map((item) => item.title || item.sessionId).join("；") }),
              confirmText: t("batchArchiveConfirm"),
              danger: true,
              onConfirm: () => { void applyBatchArchive(wsId, groupId, op, true); },
            });
            return;
          }
          openConfirm({
            title: t("batchArchiveConfirmTitle"),
            message: t("batchArchiveConfirmMessage", { n, name }),
            confirmText: t("batchArchiveConfirm"),
            onConfirm: () => { void applyBatchArchive(wsId, groupId, op, false); },
          });
          return;
        }
        openConfirm({
          title: t("batchUnarchiveConfirmTitle"),
          message: t("batchUnarchiveConfirmMessage", { n, name }),
          confirmText: t("unarchiveSession"),
          onConfirm: () => { void applyBatchArchive(wsId, groupId, op, false); },
        });
      } catch (error) {
        toast(t(op === "archive" ? "batchArchiveFailed" : "batchUnarchiveFailed", { message: lifecycleErrorMessage(error) }));
      }
    }

    function installContextMenus(ctx) {
      if (!ctx.contextMenus || typeof ctx.contextMenus.register !== "function") return;
      ctx.effect(
        () =>
          ctx.contextMenus.register({
            id: MARK + ".workspace",
            target: "workspace",
            order: 250,
            resolve: ({ workspaceId, displayTitle }) => {
              if (!workspaceId) return [];
              const ws = getWorkspace(workspaceId, false);
              const hasGroups = !!ws && ws.groups.length > 0;
              const policy = autoExpandPolicy(ws);
              const check = (mode) => (policy === mode ? "✓ " : "");
              return [
                { id: "new-session", label: t("newSession"), run: () => createSession(workspaceId) },
                { id: "new-group", label: t("newGroup") + "…", run: () => createGroup(workspaceId, null) },
                { id: "show-all", label: t("showAll"), run: () => expandAllSessions(workspaceId, false) },
                { id: "expand-groups", label: t("expandAllGroups"), run: () => setAllGroupsCollapsed(workspaceId, false) },
                { id: "collapse-groups", label: t("collapseAllGroups"), run: () => setAllGroupsCollapsed(workspaceId, true) },
                {
                  id: "manage-groups",
                  label: t("manageGroups") + "…",
                  disabled: !hasGroups,
                  run: () => openManagePanel(workspaceId),
                },
                {
                  id: "auto-expand",
                  label: t("autoExpand"),
                  disabled: !hasGroups,
                  children: [
                    {
                      id: "auto-expand:always",
                      label: check("always") + t("autoExpandAlways"),
                      disabled: policy === "always",
                      run: () => setAutoExpand(workspaceId, "always"),
                    },
                    {
                      id: "auto-expand:groupedOnly",
                      label: check("groupedOnly") + t("autoExpandGroupedOnly"),
                      disabled: policy === "groupedOnly",
                      run: () => setAutoExpand(workspaceId, "groupedOnly"),
                    },
                    {
                      id: "auto-expand:never",
                      label: check("never") + t("autoExpandNever"),
                      disabled: policy === "never",
                      run: () => setAutoExpand(workspaceId, "never"),
                    },
                  ],
                },
                {
                  id: "clear-groups",
                  label: t("clearGroups") + "…",
                  disabled: !hasGroups,
                  run: () => confirmClearGroups(workspaceId, displayTitle),
                },
                { id: "export-data", label: t("exportData"), separatorBefore: true, run: exportData },
                { id: "import-data", label: t("importData") + "…", run: pickImportFile },
              ];
            },
          }),
        MARK + ": workspace menu",
      );
      ctx.effect(
        () =>
          ctx.contextMenus.register({
            id: MARK + ".group",
            target: MARK + "-group",
            order: 100,
            resolve: ({ workspaceId, groupId }) => {
              const ws = getWorkspace(workspaceId, false);
              const group = findGroup(ws, groupId);
              if (!group) return [];
              const parentId = group.parentId ?? null;
              const siblings = sortedChildren(ws, parentId);
              const orderIndex = siblings.findIndex((candidate) => candidate.id === groupId);
              const orderLast = siblings.length - 1;
              return [
                {
                  id: "new-session",
                  label: t("newSessionInGroup"),
                  run: () => createSession(workspaceId, groupId),
                },
                { id: "subgroup", label: t("newSubgroup") + "…", run: () => createGroup(workspaceId, groupId) },
                { id: "rename", label: t("rename") + "…", run: () => beginRename(workspaceId, groupId, false) },
                {
                  id: "toggle",
                  label: group.collapsed ? t("expand") : t("collapse"),
                  run: () => toggleGroup(workspaceId, groupId),
                },
                {
                  id: "top",
                  label: t("moveTop"),
                  disabled: !group.parentId,
                  run: () => moveGroup(workspaceId, groupId, null),
                },
                {
                  id: "order",
                  label: t("orderGroups"),
                  children: [
                    {
                      id: "order:top",
                      label: t("orderTop"),
                      disabled: orderIndex <= 0,
                      run: () => moveGroupOrder(workspaceId, groupId, "top"),
                    },
                    {
                      id: "order:up",
                      label: t("orderUp"),
                      disabled: orderIndex <= 0,
                      run: () => moveGroupOrder(workspaceId, groupId, "up"),
                    },
                    {
                      id: "order:down",
                      label: t("orderDown"),
                      disabled: orderIndex < 0 || orderIndex >= orderLast,
                      run: () => moveGroupOrder(workspaceId, groupId, "down"),
                    },
                    {
                      id: "order:bottom",
                      label: t("orderBottom"),
                      disabled: orderIndex < 0 || orderIndex >= orderLast,
                      run: () => moveGroupOrder(workspaceId, groupId, "bottom"),
                    },
                    {
                      id: "order:name",
                      label: t("orderByName"),
                      separatorBefore: true,
                      disabled: siblings.length < 2,
                      run: () => sortGroupsByName(workspaceId, parentId),
                    },
                  ],
                },
                {
                  id: "appearance",
                  label: t("appearance"),
                  children: [
                    ...GROUP_COLORS.map((color) => ({
                      id: "color:" + color,
                      label:
                        (group.color === color ? "✓ " : "") +
                        "● " +
                        t("color" + color.charAt(0).toUpperCase() + color.slice(1)),
                      run: () => setGroupAppearance(workspaceId, groupId, { color: group.color === color ? null : color }),
                    })),
                    ...GROUP_ICONS.map((iconName, index) => ({
                      id: "icon:" + iconName,
                      label: (group.icon === iconName ? "✓ " : "") + t("icon" + iconName.charAt(0).toUpperCase() + iconName.slice(1)),
                      separatorBefore: index === 0,
                      run: () => setGroupAppearance(workspaceId, groupId, { icon: group.icon === iconName ? null : iconName }),
                    })),
                  ],
                },
                {
                  id: "batch-rename",
                  label: t("batchRenameSessions") + "…",
                  separatorBefore: true,
                  disabled: orderedGroupMembers(workspaceId, groupId).length === 0,
                  run: () => openBatchRenameDialog(workspaceId, groupId),
                },
                {
                  id: "batch-archive",
                  label: t("archiveGroupSessions") + "…",
                  run: () => { void runBatchArchive(workspaceId, groupId, "archive"); },
                },
                {
                  id: "batch-unarchive",
                  label: t("unarchiveGroupSessions"),
                  run: () => { void runBatchArchive(workspaceId, groupId, "unarchive"); },
                },
                {
                  id: "delete",
                  label: t("deleteGroup"),
                  danger: true,
                  separatorBefore: true,
                  run: () => confirmDeleteGroup(workspaceId, groupId),
                },
              ];
            },
          }),
        MARK + ": group menu",
      );
      ctx.effect(
        () =>
          ctx.contextMenus.register({
            id: MARK + ".ungrouped",
            target: MARK + "-ungrouped",
            order: 100,
            resolve: ({ workspaceId }) => {
              const ws = getWorkspace(workspaceId, false);
              if (!ws) return [];
              const members = orderedGroupMembers(workspaceId, UNGROUPED);
              const collapsed = ws.ungroupedCollapsed === true;
              const custom = members.some((id) => Number.isFinite(ws.sessionOrder ? ws.sessionOrder[id] : undefined));
              return [
                // R3 spec 4: a session created here must stay ungrouped.
                {
                  id: "new-session",
                  label: t("newSessionInGroup"),
                  run: () => createSession(workspaceId, UNGROUPED),
                },
                {
                  id: "toggle",
                  label: collapsed ? t("expand") : t("collapse"),
                  run: () => toggleGroup(workspaceId, UNGROUPED),
                },
                {
                  id: "reset-order",
                  label: t("orderReset"),
                  separatorBefore: true,
                  disabled: !custom,
                  run: () => resetGroupOrder(workspaceId, UNGROUPED),
                },
              ];
            },
          }),
        MARK + ": ungrouped menu",
      );
      ctx.effect(
        () =>
          ctx.contextMenus.register({
            id: MARK + ".session",
            target: "session",
            order: 350,
            resolve: ({ sessionId }) => {
              const wsId = workspaceForSession(sessionId);
              if (!wsId) return [];
              const ws = getWorkspace(wsId, false);
              const moveChildren = moveSessionMenuChildren(ws, wsId, sessionId);
              const archived = isSessionArchived(sessionId);
              const items = [
                { id: "move", label: t("moveSession"), children: moveChildren },
                { id: "rename-session", label: t("renameSession") + "…", run: () => renameOneSession(sessionId) },
                { id: "archive-session-toggle", label: archived ? t("unarchiveSession") : t("archiveSession"), run: () => { void toggleArchiveOneSession(sessionId, archived); } },
              ];
              const orderInfo = sessionOrderInfo(wsId, sessionId);
              if (orderInfo && (orderInfo.length > 1 || orderInfo.custom)) {
                const last = orderInfo.length - 1;
                items.push({
                  id: "order",
                  label: t("orderSessions"),
                  children: [
                    {
                      id: "order:top",
                      label: t("orderTop"),
                      disabled: orderInfo.index === 0,
                      run: () => moveSessionOrder(wsId, sessionId, "top"),
                    },
                    {
                      id: "order:up",
                      label: t("orderUp"),
                      disabled: orderInfo.index === 0,
                      run: () => moveSessionOrder(wsId, sessionId, "up"),
                    },
                    {
                      id: "order:down",
                      label: t("orderDown"),
                      disabled: orderInfo.index >= last,
                      run: () => moveSessionOrder(wsId, sessionId, "down"),
                    },
                    {
                      id: "order:bottom",
                      label: t("orderBottom"),
                      disabled: orderInfo.index >= last,
                      run: () => moveSessionOrder(wsId, sessionId, "bottom"),
                    },
                    {
                      id: "order:reset",
                      label: t("orderReset"),
                      separatorBefore: true,
                      disabled: !orderInfo.custom,
                      run: () => resetGroupOrder(wsId, orderInfo.groupId),
                    },
                  ],
                });
              }
              return items;
            },
          }),
        MARK + ": session menu",
      );
    }

    function openGroupMiniMenu(wsId, groupId, x, y) {
      // Reuse the platform context-menu overlay with a plugin-private target;
      // the group action buttons cover the same verbs for pointer users.
      try {
        const menus = getService("contextMenus");
        if (menus?.open) {
          menus.open({ kind: MARK + "-group", value: { workspaceId: wsId, groupId } }, { x, y });
          return;
        }
      } catch {
        /* fall through */
      }
      // Never start a rename from a failed context-menu gesture: that would
      // change the group name by accident.
      toast(t("miniMenuUnavailable"));
    }

    /** Context menu of the virtual "ungrouped" row (R3). */
    function openUngroupedMiniMenu(wsId, x, y) {
      try {
        const menus = getService("contextMenus");
        if (menus?.open) {
          menus.open({ kind: MARK + "-ungrouped", value: { workspaceId: wsId } }, { x, y });
          return;
        }
      } catch {
        /* fall through */
      }
      toast(t("miniMenuUnavailable"));
    }

    // ---------------------------------------------------------------------
    // Dialog primitives
    // ---------------------------------------------------------------------

    function openConfirm({ title, message, confirmText, danger, onConfirm }) {
      const returnFocus = document.activeElement;
      const backdrop = document.createElement("div");
      backdrop.className = "dsh-st-backdrop";
      const dialog = document.createElement("div");
      dialog.className = "dsh-st-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      const headingId = MARK + "-confirm-title";
      const heading = document.createElement("h2");
      heading.className = "dsh-st-dialog-title";
      heading.id = headingId;
      heading.textContent = title;
      dialog.setAttribute("aria-labelledby", headingId);
      const body = document.createElement("p");
      body.className = "dsh-st-dialog-message";
      body.textContent = message;
      const actions = document.createElement("div");
      actions.className = "dsh-st-dialog-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "dsh-st-btn";
      cancel.textContent = t("cancel");
      const ok = document.createElement("button");
      ok.type = "button";
      ok.className = "dsh-st-btn " + (danger ? "dsh-st-btn-danger" : "dsh-st-btn-primary");
      ok.textContent = confirmText || t("confirm");
      actions.append(cancel, ok);
      dialog.append(heading, body, actions);
      backdrop.append(dialog);

      let closed = false;
      const close = (restore) => {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        dialogEls = dialogEls.filter((item) => item !== backdrop);
        if (restore !== false) restoreFocus(returnFocus);
      };
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        } else if (event.key === "Tab") {
          trapTabKey(dialog, event);
        }
      };
      cancel.addEventListener("click", close);
      ok.addEventListener("click", () => {
        close();
        onConfirm();
      });
      backdrop.addEventListener("mousedown", (event) => {
        if (event.target === backdrop) close();
      });
      document.addEventListener("keydown", onKey, true);
      document.body.append(backdrop);
      dialogEls.push(backdrop);
      requestAnimationFrame(() => (danger ? cancel : ok).focus());
    }

    /** Import dialog with replace/merge modes and a live preview (R5). */
    function openImportDialog({ next }) {
      const empty = !hasGroupData(next);
      const preview = previewMerge(state, next);
      let selected = "replace";
      const returnFocus = document.activeElement;

      const backdrop = document.createElement("div");
      backdrop.className = "dsh-st-backdrop";
      const dialog = document.createElement("div");
      dialog.className = "dsh-st-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      const headingId = MARK + "-import-title";
      const heading = document.createElement("h2");
      heading.className = "dsh-st-dialog-title";
      heading.id = headingId;
      heading.textContent = t("importTitle");
      dialog.setAttribute("aria-labelledby", headingId);

      const modes = document.createElement("div");
      modes.className = "dsh-st-modes";
      modes.setAttribute("role", "group");
      modes.setAttribute("aria-label", t("importModeLabel"));
      const makeMode = (mode, label) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "dsh-st-mode";
        button.dataset.mode = mode;
        button.textContent = label;
        button.addEventListener("click", () => {
          selected = mode;
          paint();
        });
        return button;
      };
      const replaceButton = makeMode("replace", t("importModeReplace"));
      const mergeButton = makeMode("merge", t("importModeMerge"));
      modes.append(replaceButton, mergeButton);

      const body = document.createElement("p");
      body.className = "dsh-st-dialog-message";
      const previewList = document.createElement("ul");
      previewList.className = "dsh-st-preview";
      const actions = document.createElement("div");
      actions.className = "dsh-st-dialog-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "dsh-st-btn";
      cancel.textContent = t("cancel");
      const ok = document.createElement("button");
      ok.type = "button";
      ok.className = "dsh-st-btn dsh-st-btn-primary";
      ok.textContent = t("importConfirm");
      actions.append(cancel, ok);
      dialog.append(heading, modes, body, previewList, actions);
      backdrop.append(dialog);

      const paintList = (lines) => {
        previewList.replaceChildren();
        for (const line of lines) {
          const item = document.createElement("li");
          item.className = "dsh-st-preview-item";
          item.textContent = line;
          previewList.append(item);
        }
      };
      const paint = () => {
        replaceButton.setAttribute("aria-pressed", selected === "replace" ? "true" : "false");
        mergeButton.setAttribute("aria-pressed", selected === "merge" ? "true" : "false");
        if (selected === "merge") {
          body.textContent = t("importMergeMessage", preview);
          const lines = [];
          if (preview.added > 0) lines.push(t("previewAdd", { n: preview.added }));
          if (preview.updated > 0) lines.push(t("previewUpdate", { m: preview.updated }));
          if (preview.changes > 0) lines.push(t("previewChange", { k: preview.changes }));
          if (lines.length === 0) lines.push(t("importNothing"));
          paintList(lines);
          ok.textContent = t("importModeMerge");
          ok.className = "dsh-st-btn dsh-st-btn-primary";
        } else {
          body.textContent = empty
            ? t("importClearMessage", countState(state))
            : t("importMessage", countState(next));
          paintList([]);
          ok.textContent = t("importConfirm");
          ok.className = "dsh-st-btn " + (empty ? "dsh-st-btn-danger" : "dsh-st-btn-primary");
        }
      };
      paint();

      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        dialogEls = dialogEls.filter((item) => item !== backdrop);
        restoreFocus(returnFocus);
      };
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        } else if (event.key === "Tab") {
          trapTabKey(dialog, event);
        }
      };
      cancel.addEventListener("click", close);
      ok.addEventListener("click", () => {
        close();
        const mode = selected;
        // One Host import command, still one linear undo unit on success.
        void (async () => {
          try {
            if (mode === "merge") {
              await withHistoryAsync("importMergeData", async () => {
                const merged = previewMerge(state, next).merged;
                await sendUiCommand("state.import", { mode: "merge", state: merged });
                scheduleApply();
              });
              toast(t("importedMerged"));
            } else {
              await withHistoryAsync("importData", async () => {
                await sendUiCommand("state.import", { mode: "replace", state: next });
                scheduleApply();
              });
              toast(t("imported"));
            }
          } catch {
            /* Host failure reported inside sendUiCommand; nothing was written */
          }
        })();
      });
      backdrop.addEventListener("mousedown", (event) => {
        if (event.target === backdrop) close();
      });
      document.addEventListener("keydown", onKey, true);
      document.body.append(backdrop);
      dialogEls.push(backdrop);
      requestAnimationFrame(() => replaceButton.focus());
    }

    /**
     * Group management panel (R4): tree overview, name filter, batch
     * collapse/expand/move/delete and sort-by-name. Every action is one history
     * unit and one confirmation, matching the per-row verbs.
     */
    function openManagePanel(wsId) {
      const ws = getWorkspace(wsId, false);
      if (!ws) return;
      const returnFocus = document.activeElement;
      const backdrop = document.createElement("div");
      backdrop.className = "dsh-st-backdrop";
      const dialog = document.createElement("div");
      dialog.className = "dsh-st-dialog dsh-st-panel";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      const headingId = MARK + "-panel-title";
      const heading = document.createElement("h2");
      heading.className = "dsh-st-dialog-title";
      heading.id = headingId;
      heading.textContent = t("manageGroupsTitle");
      dialog.setAttribute("aria-labelledby", headingId);

      const filter = document.createElement("input");
      filter.type = "search";
      filter.className = "dsh-st-dialog-field";
      filter.setAttribute("aria-label", t("filterGroups"));
      filter.placeholder = t("filterGroups");

      const list = document.createElement("div");
      list.className = "dsh-st-panel-list";
      const status = document.createElement("p");
      status.className = "dsh-st-dialog-message";
      const toolbar = document.createElement("div");
      toolbar.className = "dsh-st-panel-toolbar";
      const actions = document.createElement("div");
      actions.className = "dsh-st-dialog-actions";

      const selection = new Set();
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        dialogEls = dialogEls.filter((item) => item !== backdrop);
        restoreFocus(returnFocus);
      };
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        } else if (event.key === "Tab") {
          trapTabKey(dialog, event);
        }
      };

      const button = (label, onClick, className) => {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "dsh-st-btn " + (className || "");
        element.textContent = label;
        element.addEventListener("click", onClick);
        return element;
      };

      const render = () => {
        const query = String(filter.value || "").trim().toLowerCase();
        const rows = flattenGroups(ws).filter(
          (item) => !query || item.group.name.toLowerCase().includes(query),
        );
        list.replaceChildren();
        if (rows.length === 0) {
          const empty = document.createElement("p");
          empty.className = "dsh-st-panel-empty";
          empty.textContent = t("panelEmpty");
          list.append(empty);
        }
        for (const item of rows) {
          const row = document.createElement("label");
          row.className = "dsh-st-panel-row";
          row.dataset.groupId = item.group.id;
          row.style.setProperty("--dsh-st-panel-indent", item.depth * 14 + "px");
          const check = document.createElement("input");
          check.type = "checkbox";
          check.className = "dsh-st-panel-check";
          check.checked = selection.has(item.group.id);
          check.setAttribute("aria-label", item.group.name);
          check.addEventListener("change", () => {
            if (check.checked) selection.add(item.group.id);
            else selection.delete(item.group.id);
            paintStatus();
          });
          const name = document.createElement("span");
          name.className = "dsh-st-panel-name";
          name.textContent = item.group.name;
          const count = document.createElement("span");
          count.className = "dsh-st-count";
          count.textContent = String(orderedGroupMembers(wsId, item.group.id).length);
          row.append(check, name, count);
          list.append(row);
        }
        status.textContent = selection.size ? t("selectedCount", { n: selection.size }) : "";
        rebuildMoveSelect();
      };

      const paintStatus = () => {
        status.textContent = selection.size ? t("selectedCount", { n: selection.size }) : "";
      };

      const moveSelect = document.createElement("select");
      moveSelect.className = "dsh-st-panel-select";
      moveSelect.setAttribute("aria-label", t("moveSelectedTo"));
      const rebuildMoveSelect = () => {
        moveSelect.replaceChildren();
        const top = document.createElement("option");
        top.value = "";
        top.textContent = t("moveToTopLevel");
        moveSelect.append(top);
        for (const item of flattenGroups(ws)) {
          const option = document.createElement("option");
          option.value = item.group.id;
          option.textContent = "  ".repeat(Math.min(item.depth, 6)) + item.group.name;
          moveSelect.append(option);
        }
      };

      const sortAllByName = () => {
        void (async () => {
          try {
            await withHistoryAsync("orderGroups", async () => {
              const current = getWorkspace(wsId, false);
              if (!current) return;
              const parents = new Set([null]);
              for (const group of current.groups) parents.add(group.parentId ?? null);
              for (const parentId of parents) {
                await sendUiCommand("group.sort", { workspaceId: wsId, parentId });
              }
              scheduleApply();
              toast(t("groupOrderChanged"));
            });
          } catch {
            /* reported */
          }
          render();
        })();
      };

      const setCollapsed = (collapsed) => {
        void (async () => {
          try {
            await withHistoryAsync(collapsed ? "collapse" : "expand", async () => {
              await sendUiCommand("groups.setAllCollapsed", {
                workspaceId: wsId,
                collapsed,
                includeUngrouped: false,
              });
              scheduleApply();
            });
          } catch {
            /* reported */
          }
          render();
        })();
      };

      const moveSelected = () => {
        if (!selection.size) {
          toast(t("selectNone"));
          return;
        }
        const targetId = moveSelect.value || null;
        const ids = Array.from(selection);
        void (async () => {
          try {
            await withHistoryAsync("moveGroup", async () => {
              for (const id of ids) {
                const current = getWorkspace(wsId, false);
                const group = findGroup(current, id);
                if (!current || !group) continue;
                if (targetId && (id === targetId || collectGroupIds(current, id).has(targetId))) continue;
                await sendUiCommand("group.move", { workspaceId: wsId, groupId: id, parentId: targetId });
              }
              scheduleApply();
              toast(t("groupMoved"));
            });
          } catch {
            /* reported */
          }
          render();
        })();
      };

      const deleteSelected = () => {
        if (!selection.size) {
          toast(t("selectNone"));
          return;
        }
        const ids = Array.from(selection);
        openConfirm({
          title: t("deleteSelectedTitle"),
          message: t("deleteSelectedMessage", { n: ids.length }),
          confirmText: t("delete"),
          danger: true,
          onConfirm: async () => {
            try {
              await withHistoryAsync("deleteGroup", async () => {
                for (const id of ids) await removeGroupSilent(wsId, id);
                scheduleApply();
                toast(t("deleteSelectedDone", { n: ids.length }));
              });
            } catch {
              /* reported */
            }
            selection.clear();
            render();
          },
        });
      };

      toolbar.append(
        button(t("selectAll"), () => {
          for (const item of flattenGroups(ws)) selection.add(item.group.id);
          render();
        }),
        button(t("selectNone"), () => {
          selection.clear();
          render();
        }),
        button(t("expandAllGroups"), () => setCollapsed(false)),
        button(t("collapseAllGroups"), () => setCollapsed(true)),
        button(t("orderByName"), sortAllByName),
        button(t("deleteSelected"), deleteSelected, "dsh-st-btn-danger"),
      );
      const moveToolbar = document.createElement("div");
      moveToolbar.className = "dsh-st-panel-toolbar";
      moveToolbar.append(moveSelect, button(t("moveSelectedTo"), moveSelected));
      const footer = document.createElement("div");
      footer.className = "dsh-st-dialog-actions";
      footer.append(button(t("close"), close));
      actions.append(footer);

      dialog.append(heading, filter, list, status, toolbar, moveToolbar, actions);
      backdrop.append(dialog);
      filter.addEventListener("input", render);
      backdrop.addEventListener("mousedown", (event) => {
        if (event.target === backdrop) close();
      });
      document.addEventListener("keydown", onKey, true);
      document.body.append(backdrop);
      dialogEls.push(backdrop);
      render();
      requestAnimationFrame(() => filter.focus());
    }

    function toastHost() {
      if (toastElsHost && toastElsHost.isConnected) return toastElsHost;
      toastElsHost = document.createElement("div");
      toastElsHost.className = "dsh-st-toasts";
      // R11: a polite live region announces every toast to screen readers.
      toastElsHost.setAttribute("role", "status");
      toastElsHost.setAttribute("aria-live", "polite");
      toastElsHost.setAttribute("aria-atomic", "false");
      document.body.append(toastElsHost);
      return toastElsHost;
    }

    function toast(text) {
      const host = toastHost();
      const element = document.createElement("div");
      element.className = "dsh-st-toast";
      element.textContent = text;
      host.append(element);
      toastEl = element;
      // Queue, never replace: keep the last few visible, drop the oldest.
      while (host.childElementCount > TOAST_LIMIT && host.children.length > 0) {
        const oldest = host.children[0];
        if (typeof oldest.remove === "function") oldest.remove();
        if (oldest === toastEl) break;
      }
      setTimeout(() => {
        // Only this element leaves; a newer toast is never cleared by an old timer.
        if (typeof element.remove === "function") element.remove();
        if (toastEl === element) toastEl = null;
      }, 2200);
    }

    // ---------------------------------------------------------------------
    // Copy Session ID shortcut (session header menu + page-level fallback)
    // ---------------------------------------------------------------------

    function copyWorkspaceText(key) {
      try {
        const locale = getService("locale");
        if (locale && typeof locale.bind === "function") {
          const translate = locale.bind("workspace");
          const value = typeof translate === "function" ? translate(key) : "";
          if (value) return String(value);
        }
      } catch {
        /* fall back to the plugin dictionary */
      }
      return "";
    }

    function copyShortcutLabel() {
      return copyWorkspaceText("menu.sessionId") || t("copySessionIdLabel");
    }

    function copyResultMessage(success) {
      const key = success ? "toast.sessionIdCopied" : "toast.sessionIdCopyFailed";
      return copyWorkspaceText(key) || t(success ? "sessionIdCopied" : "sessionIdCopyFailed");
    }

    async function writeClipboardText(text) {
      try {
        const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
        if (clipboard && typeof clipboard.writeText === "function") {
          try {
            await clipboard.writeText(text);
            return true;
          } catch {
            /* fall through to execCommand */
          }
        }
      } catch {
        /* navigator is unavailable in this environment */
      }
      let exec;
      try {
        exec = typeof document.execCommand === "function" ? document.execCommand.bind(document) : undefined;
      } catch {
        exec = undefined;
      }
      if (!exec) return false;
      const focused = document.activeElement;
      const el = document.createElement("textarea");
      el.value = text;
      el.setAttribute("readonly", "");
      el.style.position = "fixed";
      el.style.left = "-9999px";
      try {
        document.body.appendChild(el);
        if (typeof el.select === "function") el.select();
        return !!exec("copy");
      } catch {
        return false;
      } finally {
        if (typeof el.remove === "function") el.remove();
        else if (el.parentNode) el.parentNode.removeChild(el);
        if (focused && typeof focused.focus === "function") {
          try {
            focused.focus({ preventScroll: true });
          } catch {
            try {
              focused.focus();
            } catch {
              /* ignore */
            }
          }
        }
      }
    }

    function deliverCopyResult(success, menus) {
      const message = copyResultMessage(success);
      try {
        if (menus && typeof menus.notify === "function") {
          menus.notify(message, success);
          return;
        }
      } catch {
        /* fall back to the plugin toast */
      }
      toast(message);
    }

    function runCopySessionId(sessionId, menus) {
      // Close the header menu first; ContextMenu's notice overlay stays mounted.
      try {
        if (menus && typeof menus.close === "function") menus.close();
      } catch {
        /* copy still works when the menu cannot be closed */
      }
      const value = sessionId == null ? "" : String(sessionId);
      void Promise.resolve()
        .then(() => writeClipboardText(value))
        .then((ok) => deliverCopyResult(!!ok, menus))
        .catch(() => deliverCopyResult(false, menus));
    }

    // DSH 0.4.0 uses two menu targets for sessions: "session" (sidebar row menu and
    // row context menu) and "sessionHeader" (conversation header menu). Both point at
    // the "Copy Session ID" item, so the copy shortcut must accept either kind.
    function activeCopyMenuTarget(menus) {
      try {
        const active = menus && menus.active && typeof menus.active.getSnapshot === "function"
          ? menus.active.getSnapshot()
          : null;
        if (active && (active.kind === "session" || active.kind === "sessionHeader") && active.value && active.value.sessionId) {
          return active;
        }
      } catch {
        /* the menu service is optional */
      }
      return null;
    }

    function activeSessionHeaderId(menus) {
      const active = activeCopyMenuTarget(menus);
      return active ? active.value.sessionId : null;
    }

    function mainViewSessionId() {
      try {
        const sessions = getService("sessions");
        const snapshot = sessions && sessions.list && typeof sessions.list.getSnapshot === "function"
          ? sessions.list.getSnapshot()
          : null;
        const byId = snapshot && snapshot.byId;
        if (!byId || typeof byId !== "object") return null;
        const current = Object.values(byId).find((row) => row && row.id && (row.retainedBy?.mainView || 0) > 0);
        return current ? current.id : null;
      } catch {
        return null;
      }
    }

    function resolveCopySessionId(context) {
      const menus = getService("contextMenus");
      const headerId = activeSessionHeaderId(menus);
      if (headerId) {
        // The visible session-header menu owns the target, whatever its row.
        return { status: "handled", run: () => runCopySessionId(headerId, menus) };
      }
      // Desktop Windows/macOS bypasses the service's region/modal filters for
      // keyboard bindings, so reject editable, terminal and modal contexts here.
      if (!context || context.region !== "page" || context.modal !== null) return "pass";
      const currentId = mainViewSessionId();
      if (!currentId) return "pass";
      return { status: "handled", run: () => runCopySessionId(currentId, menus) };
    }

    function copyMenuCatalogEntry() {
      try {
        const shortcuts = getService("shortcuts");
        const catalog = shortcuts && shortcuts.catalog;
        const snapshot = catalog && typeof catalog.getSnapshot === "function" ? catalog.getSnapshot() : catalog;
        if (Array.isArray(snapshot)) {
          return snapshot.find((row) => row && row.id === COPY_SHORTCUT_ID) || null;
        }
      } catch {
        /* the shortcut service is optional */
      }
      return null;
    }

    function copyButtonLabel(button) {
      try {
        for (const child of Array.from(button.children || [])) {
          if (!child || typeof child.getAttribute !== "function") continue;
          if (child.getAttribute("aria-hidden") === "true") continue;
          if (child.getAttribute(COPY_HINT_ATTR) !== null) continue;
          const text = String(child.textContent || "").trim();
          if (text) return text;
        }
        return String(button.textContent || "").trim();
      } catch {
        return "";
      }
    }

    function clearCopyButtonHint(button) {
      if (!button) return;
      let children = [];
      try {
        children = Array.from(button.children || []);
      } catch {
        children = [];
      }
      for (const child of children) {
        if (child && typeof child.getAttribute === "function" && child.getAttribute(COPY_HINT_ATTR) !== null) {
          try {
            child.remove();
          } catch {
            try {
              button.removeChild(child);
            } catch {
              /* ignore */
            }
          }
        }
      }
      try {
        const bound = typeof button.getAttribute === "function" && button.getAttribute(COPY_BOUND_ATTR) !== null;
        if (bound) {
          button.removeAttribute("aria-keyshortcuts");
          button.removeAttribute(COPY_BOUND_ATTR);
        }
      } catch {
        /* ignore */
      }
    }

    function applyCopyButtonHint(button, entry) {
      const keys = entry && Array.isArray(entry.keys) ? entry.keys : [];
      if (keys.length === 0) {
        clearCopyButtonHint(button);
        return;
      }
      const aria = entry.aria ? String(entry.aria) : "";
      const signature = keys.map(String).join("\u0001") + "|" + aria;
      let children = [];
      try {
        children = Array.from(button.children || []);
      } catch {
        children = [];
      }
      const existing = children.filter((child) => child && typeof child.getAttribute === "function"
        && child.getAttribute(COPY_HINT_ATTR) !== null);
      let ariaMatches = true;
      try {
        if (aria) ariaMatches = button.getAttribute("aria-keyshortcuts") === aria && button.getAttribute(COPY_BOUND_ATTR) !== null;
        else ariaMatches = button.getAttribute(COPY_BOUND_ATTR) === null;
      } catch {
        ariaMatches = false;
      }
      if (existing.length === 1 && existing[0].getAttribute(COPY_HINT_ATTR) === signature && ariaMatches) return;
      clearCopyButtonHint(button);
      const hint = document.createElement("span");
      hint.className = "dsh-st-menu-shortcut";
      hint.setAttribute(COPY_HINT_ATTR, signature);
      hint.setAttribute("aria-hidden", "true");
      for (const raw of keys) {
        const key = String(raw);
        const node = document.createElement(key === "+" ? "span" : "kbd");
        node.className = key === "+" ? "dsh-st-menu-key-sep" : "dsh-st-menu-key";
        node.textContent = key;
        hint.append(node);
      }
      if (aria) {
        try {
          button.setAttribute("aria-keyshortcuts", aria);
          button.setAttribute(COPY_BOUND_ATTR, "1");
        } catch {
          /* ignore */
        }
      }
      button.append(hint);
    }

    function installCopySessionShortcut(ctx) {
      if (disposed) return;
      let shortcuts;
      try {
        shortcuts = ctx && (ctx.shortcuts || (typeof ctx.get === "function" ? ctx.get("shortcuts") : undefined));
      } catch {
        shortcuts = undefined;
      }
      if (!shortcuts || typeof shortcuts.register !== "function") {
        copyDiagBox({ where: "install", svc: !!shortcuts, register: shortcuts ? typeof shortcuts.register : "no-service" });
        return;
      }
      if (copyShortcutFeature) {
        try {
          copyShortcutFeature.dispose();
        } catch {
          /* ignore a stale feature */
        }
        copyShortcutFeature = null;
      }

      let featureDisposed = false;
      let scheduled = false;
      let frameCancel = null;
      let observer = null;
      let commandDisposer = null;
      const subscriptions = [];
      const buttons = new Set();
      const diag = {
        where: "install",
        svc: !!shortcuts,
        register: typeof shortcuts.register,
        runtime: shortcuts.runtime ?? null,
        platform: shortcuts.platform ?? null,
        registered: false,
        regErr: null,
        expected: null,
        catalog: null,
        active: null,
        menus: 0,
        rows: 0,
        matched: 0,
        labels: [],
      };
      copyDiagBox(diag);

      function removeAllHints() {
        for (const button of Array.from(buttons)) {
          try {
            clearCopyButtonHint(button);
          } catch {
            /* ignore */
          }
        }
        buttons.clear();
        try {
          for (const hint of Array.from(document.querySelectorAll("[" + COPY_HINT_ATTR + "]"))) {
            let button = null;
            try {
              button = typeof hint.closest === "function" ? hint.closest("button") : hint.parentElement;
            } catch {
              button = hint.parentElement || null;
            }
            if (button) clearCopyButtonHint(button);
            else if (typeof hint.remove === "function") hint.remove();
          }
        } catch {
          /* ignore */
        }
      }

      function decorate() {
        if (featureDisposed || disposed) return;
        let active = null;
        let rawKind = null;
        try {
          const menus = getService("contextMenus");
          const snapshot = menus && menus.active && typeof menus.active.getSnapshot === "function"
            ? menus.active.getSnapshot()
            : null;
          rawKind = snapshot && snapshot.kind ? String(snapshot.kind) : null;
          active = activeCopyMenuTarget(menus);
        } catch {
          active = null;
        }
        diag.active = active ? String(active.kind) : rawKind === null ? "null" : rawKind;
        if (!active) {
          removeAllHints();
          copyDiagBox(diag);
          return;
        }
        const expected = copyShortcutLabel();
        // Fallback labels keep the decoration working when the workspace locale
        // lookup is unavailable; when it resolves, only its label is matched.
        const localeLabel = copyWorkspaceText("menu.sessionId");
        const expectedLabels = localeLabel
          ? (expected && expected !== localeLabel ? [expected, localeLabel] : [localeLabel])
          : ["复制 Session ID", "Copy Session ID"];
        const entry = copyMenuCatalogEntry();
        const matching = new Set();
        let menuNodes = [];
        let rowCount = 0;
        const seenLabels = [];
        try {
          menuNodes = Array.from(document.querySelectorAll('[role="menu"]'));
        } catch {
          menuNodes = [];
        }
        for (const menuNode of menuNodes) {
          let rows = [];
          try {
            rows = Array.from(menuNode.querySelectorAll('button[role="menuitem"]'));
          } catch {
            rows = [];
          }
          for (const button of rows) {
            if (!button) continue;
            rowCount += 1;
            const label = copyButtonLabel(button);
            if (label && seenLabels.length < 8 && !seenLabels.includes(label)) seenLabels.push(label);
            if (!expectedLabels.includes(label)) continue;
            matching.add(button);
          }
        }
        diag.expected = expected;
        diag.menus = menuNodes.length;
        diag.rows = rowCount;
        diag.matched = matching.size;
        diag.labels = seenLabels;
        diag.catalog = entry ? { keys: entry.keys || [], aria: entry.aria || "" } : null;
        copyDiagBox(diag);
        for (const button of Array.from(buttons)) {
          if (!matching.has(button)) {
            clearCopyButtonHint(button);
            buttons.delete(button);
          }
        }
        for (const button of matching) {
          buttons.add(button);
          try {
            applyCopyButtonHint(button, entry);
          } catch {
            /* keep the tree usable even if decoration fails */
          }
        }
      }

      function runScheduled() {
        frameCancel = null;
        if (featureDisposed || disposed) return;
        decorate();
      }

      function schedule() {
        if (featureDisposed || disposed || scheduled) return;
        scheduled = true;
        try {
          if (typeof requestAnimationFrame === "function") {
            const id = requestAnimationFrame(() => {
              scheduled = false;
              runScheduled();
            });
            frameCancel = () => {
              if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id);
            };
          } else {
            const id = setTimeout(() => {
              scheduled = false;
              runScheduled();
            }, 0);
            frameCancel = () => clearTimeout(id);
          }
        } catch {
          scheduled = false;
        }
      }

      function subscribe(source) {
        try {
          if (!source || typeof source.subscribe !== "function") return;
          const off = source.subscribe(schedule);
          if (typeof off === "function") subscriptions.push(off);
          else if (off && typeof off.dispose === "function") subscriptions.push(() => off.dispose());
        } catch {
          /* optional reactivity */
        }
      }

      const feature = {
        dispose() {
          if (featureDisposed) return;
          featureDisposed = true;
          scheduled = false;
          try {
            if (frameCancel) frameCancel();
          } catch {
            /* ignore */
          }
          frameCancel = null;
          try {
            if (observer) observer.disconnect();
          } catch {
            /* ignore */
          }
          observer = null;
          for (const off of subscriptions.splice(0)) {
            try {
              if (typeof off === "function") off();
            } catch {
              /* ignore */
            }
          }
          removeAllHints();
          if (typeof commandDisposer === "function") {
            try {
              commandDisposer();
            } catch {
              /* ignore */
            }
          }
          commandDisposer = null;
          if (copyShortcutFeature === feature) copyShortcutFeature = null;
        },
      };

      try {
        const root = document.body || document.documentElement;
        if (root && typeof MutationObserver === "function") {
          observer = new MutationObserver((records) => {
            if (featureDisposed || disposed) return;
            let onlyOwnNodes = records.length > 0;
            for (const record of records) {
              for (const node of Array.from(record.addedNodes || []).concat(Array.from(record.removedNodes || []))) {
                const element = node && node.nodeType === 1 ? node : null;
                if (!element || typeof element.getAttribute !== "function" || element.getAttribute(COPY_HINT_ATTR) === null) {
                  onlyOwnNodes = false;
                  break;
                }
              }
              if (!onlyOwnNodes) break;
            }
            if (!onlyOwnNodes) schedule();
          });
          observer.observe(root, { childList: true, subtree: true });
        }
      } catch {
        /* DOM observation is optional */
      }

      subscribe(shortcuts.catalog);
      try {
        const menus = getService("contextMenus");
        if (menus) subscribe(menus.active);
      } catch {
        /* ignore */
      }
      try {
        const locale = getService("locale");
        if (locale) subscribe(locale);
      } catch {
        /* ignore */
      }

      try {
        const off = shortcuts.register({
          id: COPY_SHORTCUT_ID,
          label: copyShortcutLabel,
          aliases: ["copy session id", "copy session id shortcut", "复制 session id", "复制会话 id", "复制会话id"],
          defaults: {
            "desktop:windows": { code: "KeyC", modifiers: ["primary", "shift"] },
            "desktop:macos": { code: "KeyC", modifiers: ["primary", "shift"] },
            "web:windows": { code: "KeyC", modifiers: ["primary", "shift"] },
            "web:macos": { code: "KeyC", modifiers: ["primary", "shift"] },
          },
          regions: ["page"],
          modals: ["sidebar", "other"],
          resolve: resolveCopySessionId,
        });
        diag.registered = true;
        if (typeof ctx.effect === "function") {
          commandDisposer = ctx.effect(() => () => {
            try {
              if (typeof off === "function") off();
            } catch {
              /* ignore */
            }
          }, MARK + ": copy session id shortcut");
        } else if (typeof off === "function") {
          commandDisposer = off;
        }
      } catch (error) {
        // A duplicate id / reserved conflict must never take down the sidebar tree.
        diag.regErr = String((error && (error.name ? error.name + ": " : "") + (error.message || error)) || error);
        try {
          console.warn("[" + MARK + "] copy session ID shortcut registration failed", error);
        } catch {
          /* ignore */
        }
      }
      copyDiagBox(diag);

      copyShortcutFeature = feature;
      schedule();
    }

    // ---- dialog focus management (R11) ------------------------------------

    function dialogFocusables(dialog) {
      const nodes = [];
      const walk = (node) => {
        for (const child of Array.from(node.children || [])) {
          const tag = String(child.tagName || "").toUpperCase();
          if (tag === "BUTTON" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "A") {
            if (child.disabled !== true) nodes.push(child);
          }
          walk(child);
        }
      };
      walk(dialog);
      return nodes;
    }

    function trapTabKey(dialog, event) {
      const nodes = dialogFocusables(dialog);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      const inside = active && typeof dialog.contains === "function" ? dialog.contains(active) : false;
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          if (typeof last.focus === "function") last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        if (typeof first.focus === "function") first.focus();
      }
    }

    function restoreFocus(element) {
      if (!element || typeof element.focus !== "function") return;
      try {
        element.focus();
      } catch {
        /* the trigger may be gone */
      }
    }

    // ---------------------------------------------------------------------
    // Utilities / lifecycle
    // ---------------------------------------------------------------------

    function cssEscape(value) {
      if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
      return String(value).replace(/["\\]/g, "\\$&");
    }

    function injectStyle() {
      if (styleEl) return;
      styleEl = document.createElement("style");
      styleEl.id = MARK + "-style";
      styleEl.textContent = CSS;
      document.head.append(styleEl);
    }

    function observe() {
      if (observer) return;
      observer = new MutationObserver((records) => {
        if (disposed) return;
        if (applying) {
          applyQueued = true;
          return;
        }
        for (const record of records) {
          if (record.type !== "childList") continue;
          // Our own group headers live in a plugin container; appending or
          // removing them must not schedule another layout pass.
          const target = record.target;
          if (
            target &&
            typeof target.closest === "function" &&
            target.closest("[data-dsh-st-container]")
          ) {
            continue;
          }
          let structural = false;
          for (const list of [record.addedNodes, record.removedNodes]) {
            for (const node of list || []) {
              // Text-only mutations do not change the row structure.
              if (node && node.nodeType === 1) {
                structural = true;
                break;
              }
            }
            if (structural) break;
          }
          if (structural) {
            scheduleApply();
            return;
          }
        }
      });
      attachObserverTarget();
    }

    /**
     * Keep the observer on the sidebar tree instead of document.body so
     * typing in the chat does not re-run the sidebar layout. Fall back to body
     * until the sidebar is mounted, and retry attaching from applyNow.
     */
    function attachObserverTarget() {
      if (!observer) return;
      let target = document.body;
      try {
        const tree = document.querySelector('[role="tree"]');
        if (tree) target = tree.parentElement || tree;
      } catch {
        target = document.body;
      }
      if (observer.__dshSessionTreeTarget === target) return;
      observer.disconnect();
      observer.observe(target, { childList: true, subtree: true });
      observer.__dshSessionTreeTarget = target;
    }

    function cleanup() {
      disposed = true;
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (historyShortcutDisposer) {
        try {
          historyShortcutDisposer();
        } catch {
          /* ignore */
        }
        historyShortcutDisposer = null;
      }
      if (copyShortcutFeature) {
        try {
          copyShortcutFeature.dispose();
        } catch {
          /* ignore */
        }
        copyShortcutFeature = null;
      }
      clearHistory();
      replaying = false;
      if (storageHandler) {
        window.removeEventListener("storage", storageHandler);
        storageHandler = null;
      }
      for (const [section, ui] of Array.from(sectionUis.entries())) disposeSectionUi(section, ui);
      for (const dialog of dialogEls.splice(0)) dialog.remove();
      if (toastElsHost) {
        toastElsHost.remove();
        toastElsHost = null;
      }
      if (toastEl) {
        toastEl.remove();
        toastEl = null;
      }
      if (styleEl) {
        styleEl.remove();
        styleEl = null;
      }
      editing = null;
      expandedAttempted.clear();
      autoExpandWarned.clear();
      expandAttempts.clear();
      expanding.clear();
      sectionUis.clear();
      if (hostPollTimer !== null) {
        clearInterval(hostPollTimer);
        hostPollTimer = null;
      }
      if (hostWakeHandler) {
        document.removeEventListener("visibilitychange", hostWakeHandler);
        window.removeEventListener("focus", hostWakeHandler);
        hostWakeHandler = null;
      }
      if (hydrateRetryTimer !== null) {
        clearTimeout(hydrateRetryTimer);
        hydrateRetryTimer = null;
      }
      hydrateGeneration += 1;
      hostRpc = null;
      hostMode = false;
      hostPolling = false;
      hostLoaded = false;
      hostRevision = 0;
      hostUnavailableWarned = false;
      rpcChain = Promise.resolve();
      applyQueued = false;
      if (window.__DSH_SESSION_TREE_INSTANCE__ === instance) {
        delete window.__DSH_SESSION_TREE_INSTANCE__;
        delete window.__DSH_SESSION_TREE__;
      }
    }

    function apply(ctx) {
      debug("ST apply:start");
      if (window.__DSH_SESSION_TREE_INSTANCE__) {
        try {
          window.__DSH_SESSION_TREE_INSTANCE__.dispose();
        } catch {
          /* ignore a stale instance */
        }
      }
      if (!document.body) {
        debug("ST apply: no body", true);
        return;
      }
      ctxRef = ctx;
      state = loadState();
      injectStyle();
      observe();

      // Context menus are optional for the first paint: apply immediately so
      // the tree renders even if the menu service has not activated yet.
      try {
        ctx.inject(["contextMenus"], (scope) => {
          try {
            installContextMenus(scope);
            debug("ST menus:on");
          } catch (error) {
            console.error("[" + MARK + "] context menus failed", error);
          }
        });
      } catch (error) {
        console.warn("[" + MARK + "] context menu service unavailable", error);
      }

      // The copy-session-ID shortcut is optional as well: older DSH builds
      // without the shortcut service keep the sidebar tree intact.
      try {
        ctx.inject(["shortcuts"], (scope) => {
          try {
            copyDiagBox({ where: "inject-cb" });
            installCopySessionShortcut(scope);
            debug("ST copy shortcut:on");
          } catch (error) {
            copyDiagBox({ where: "install-threw", err: String((error && error.message) || error) });
            console.warn("[" + MARK + "] copy session ID shortcut failed", error);
          }
        });
      } catch (error) {
        copyDiagBox({ where: "inject-threw", err: String((error && error.message) || error) });
        console.warn("[" + MARK + "] shortcut service unavailable", error);
      }

      // Host is the single writer. Until the authenticated Connection RPC is
      // available the cached tree is rendered read-only; no local writes.
      try {
        ctx.inject(["connection"], (scope) => {
          try {
            const connection = scope.connection || (typeof scope.get === "function" ? scope.get("connection") : undefined);
            const rpc = connection && connection.rpc;
            if (rpc && typeof rpc.call === "function") void hydrateFromHost(rpc);
          } catch (error) {
            console.warn("[" + MARK + "] host connection unavailable", error);
          }
        });
      } catch (error) {
        console.warn("[" + MARK + "] connection service unavailable", error);
      }

      storageHandler = (event) => {
        if (event.key !== STORAGE_KEY) return;
        // The cache is not write authority. Refresh from the Host; only when
        // the Host is offline fall back to rendering the cached read-only copy.
        if (hostMode && hostRpc) {
          void pollHostState(true);
          return;
        }
        state = loadState();
        clearHistory();
        scheduleApply();
      };
      window.addEventListener("storage", storageHandler);
      installHistoryShortcuts();

      instance.dispose = cleanup;
      window.__DSH_SESSION_TREE_INSTANCE__ = instance;
      window.__DSH_SESSION_TREE__ = {
        get state() {
          return state;
        },
        get hostMode() {
          return hostMode;
        },
        get hostLoaded() {
          return hostLoaded;
        },
        apply: applyNow,
        createGroup,
        moveSession,
        moveGroup,
        expandAllSessions,
        exportData,
        exportJson,
        importData: pickImportFile,
        importJson: importDataFromText,
        refreshFromHost: () => pollHostState(true),
        reset: resetAllGroups,
        undo,
        redo,
        canUndo,
        canRedo,
        clearHistory,
        get history() {
          return { past: historyPast.length, future: historyFuture.length, limit: HISTORY_LIMIT };
        },
      };

      ctx.effect(() => () => cleanup(), MARK + ": sidebar tree");
      scheduleApply();

      setTimeout(() => {
        if (disposed) return;
        debug("ST ready · apply");
        for (const wsId of Object.keys(state.workspaces)) {
          if (state.workspaces[wsId]?.groups?.length) maybeExpandAll(wsId);
        }
        expandGroupedOverflows();
      }, 300);

      // The first paint can precede both the native overflow row and the
      // asynchronous host-state hydration. Retry a few times instead of
      // leaving every grouped session behind "show more" after a restart.
      for (const wait of [1200, 3000]) {
        setTimeout(() => {
          if (disposed) return;
          for (const wsId of Object.keys(state.workspaces)) {
            if (state.workspaces[wsId]?.groups?.length) maybeExpandAll(wsId);
          }
          expandGroupedOverflows();
        }, wait);
      }

      console.info("[" + MARK + "] ready");
    }

    debug("ST module · waiting for apply");
    exports.apply = apply;
    exports.inject = [];
    return module.exports;
  },
});
