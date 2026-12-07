import React from 'react';
import { OreButton } from './Ore.jsx';
import { X } from 'lucide-react';

/** 发现新版本确认弹窗：展示提交详情，由用户选择立即更新或暂不更新（启动自动检查与设置页检查更新共用） */
export function UpdateNotice({ info, onUpdate, onClose }) {
  // 归一化提交列表：清 ANSI 色码 / \r、去空行，避免不同机器 git 配置差异导致详情空白
  const commits = (Array.isArray(info.commits) ? info.commits : [])
    .map((c) => String(c ?? '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '').trim())
    .filter(Boolean);
  const current = info.current || '未知';
  const behind = Number(info.behind) || 0;
  return (
    <>
      {/* 遮罩仅用于压暗背景：空白处点击不关闭，避免操作中误关弹窗；层级高于设置页 */}
      <div className="mask update-notice-mask" />
      <section className="modal update-notice" role="dialog" aria-label="发现新版本">
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">UPDATE AVAILABLE</div>
            <h2>发现新版本</h2>
          </div>
          <OreButton color="secondary" onClick={onClose} ariaLabel="暂不更新"><X size={16} /></OreButton>
        </div>
        <div className="update-notice-body">
          <p className="update-notice-summary">
            当前提交 <code>{current}</code>，远程 <code>{info.upstream || 'origin'}</code> 领先 <b>{behind}</b> 个提交
            {info.version ? `（v${info.version}）` : ''}。
          </p>
          <div className="panel-kicker">COMMITS · 更新详情（{commits.length}）</div>
          {commits.length ? (
            <ul className="update-commits">
              {commits.map((c, i) => <li key={i}>{c}</li>)}
            </ul>
          ) : (
            <p className="update-commits-empty">
              未能读取提交明细（behind={behind}）。可稍后在「设置 → 检查更新」重试，或运行 last update 更新。
            </p>
          )}
        </div>
        <div className="update-notice-actions">
          <OreButton variant="hero" onClick={onUpdate}>立即更新</OreButton>
          <OreButton color="secondary" onClick={onClose}>暂不更新</OreButton>
        </div>
      </section>
    </>
  );
}

export default UpdateNotice;
