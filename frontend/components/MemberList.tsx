"use client";

import { Copy, short } from "@/components/widgets";

/**
 * Signer list with progressive disclosure: one line per member (index, short
 * hash, role tags), the full key hash only on demand. Ten hashes in a table are
 * noise; a scannable list is not.
 */
export default function MemberList({
  members,
  admin,
  auditor,
  me,
  label,
}: {
  members: string[];
  admin?: string;
  auditor?: string;
  me?: string | null;
  label?: string;
}) {
  return (
    <div className="members">
      {label && <span className="eyebrow">{label}</span>}
      {members.map((member, index) => (
        <details className="member" key={member}>
          <summary>
            <span className="member-ix">{String(index + 1).padStart(2, "0")}</span>
            <span className="mono member-hash">{short(member, 10, 6)}</span>
            <span className="member-tags">
              {member === admin && <em className="tag">admin</em>}
              {member === auditor && <em className="tag alt">auditor</em>}
              {me === member && <em className="tag you">you</em>}
            </span>
          </summary>
          <div className="member-full">
            <code className="mono">{member}</code>
            <Copy value={member} />
          </div>
        </details>
      ))}
    </div>
  );
}
