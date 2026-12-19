import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';

export default function MemoryStateView({ language = 'python', frames = [], heap = [] }) {
  useUiLocale();
  const stackTitle = language === 'rust' ? ui('스택 · 소유권 (코드 분석)') : language === 'java'
    ? ui('JVM 스택 프레임 & 변수')
    : language === 'cpp'
      ? ui('스택 메모리 (Stack Frames)')
      : ui('콜스택 & 변수 상태');

  const heapTitle = language === 'rust' ? ui('힙 · 논리 참조 (추정)') : language === 'java'
    ? ui('JVM 힙 객체 (Heap)')
    : language === 'cpp'
      ? ui('동적 힙 메모리 (Heap)')
      : ui('힙 객체 참조 (Heap)');

  return (
    <div className="cv-memory-grid">
      {/* Stack Frames & Local Variables */}
      <section className="cv-mem-section">
        <header className="cv-mem-head">
          <strong>{stackTitle}</strong>
          <span className="cv-meta-pill">{frames.length}</span>
        </header>
        <div className="cv-frames-list">
          {frames.map((frame, fIdx) => {
            const isActive = fIdx === frames.length - 1;
            return (
              <div key={`${frame.name}-${fIdx}`} className={`cv-frame-card${isActive ? ' is-active' : ''}`}>
                <div className="cv-frame-title">
                  <code>{frame.name}</code>
                  <span className="cv-line-pill">L{frame.line}</span>
                </div>
                {(!frame.vars || frame.vars.length === 0) ? (
                  <div className="cv-empty-inline">{ui('지역 변수 없음')}</div>
                ) : (
                  <div className="cv-var-rows">
                    {frame.vars.slice(0, 24).map(v => (
                      <div key={v.name} className={`cv-var-row is-${v.status || 'same'}`}>
                        <div className="cv-var-left">
                          <span className="cv-var-name">{v.name}</span>
                          <span className="cv-type-pill">{v.type}</span>
                          {v.stackAddr && <code className="cv-addr-pill">{v.stackAddr}</code>}
                        </div>
                        <div className="cv-var-right">
                          {v.status === 'changed' && v.prevValue != null && (
                            <span className="cv-var-prev" title={v.prevValue}>{String(v.prevValue).slice(0, 22)} →</span>
                          )}
                          <code className="cv-var-val" title={v.value}>{String(v.value).slice(0, 48)}</code>
                          {v.ref && <code className="cv-ref-pill">→ {v.ref}</code>}
                          {v.status === 'new' && <span className="cv-diff-tag is-new">{ui('신규')}</span>}
                          {v.status === 'changed' && <span className="cv-diff-tag is-changed">{ui('변경')}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Heap Objects */}
      <section className="cv-mem-section">
        <header className="cv-mem-head">
          <strong>{heapTitle}</strong>
          <span className="cv-meta-pill">{heap.length}</span>
        </header>
        {heap.length === 0 ? (
          <div className="cv-empty-inline">{ui('할당된 힙 객체가 없습니다.')}</div>
        ) : (
          <div className="cv-heap-cards">
            {heap.slice(0, 18).map(block => (
              <div key={block.addr} className={`cv-heap-block${block.freed ? ' is-freed' : ''}`}>
                <div className="cv-heap-block-head">
                  <code className="cv-addr-pill">{block.addr}</code>
                  <span className="cv-type-pill">{block.type}</span>
                  {block.refCount > 0 && <span className="cv-refcount-pill">rc:{block.refCount}</span>}
                  <span className={`cv-life-pill${block.freed ? ' is-freed' : ' is-live'}`}>
                    {block.freed ? 'FREED' : 'LIVE'}
                  </span>
                </div>
                <code className="cv-heap-summary" title={block.summary}>{String(block.summary).slice(0, 64)}</code>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
