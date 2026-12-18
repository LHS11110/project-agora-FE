import { useEffect, useId, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import FreLogBrand from '../components/frelog/FreLogBrand.jsx';
import LanguageSwitcher from '../i18n/LanguageSwitcher.jsx';
import { getLocale, ui } from '../i18n/locale.js';
import { useUiLocale } from '../i18n/useUiLocale.js';
import { Link, Navigate, useParams } from '../routing.jsx';
import { useAuth } from '../state/AuthContext.jsx';
import { findTutorial, searchTutorials, tutorialCategories, tutorialParts, tutorialPath, tutorials, tutorialText } from '../tutorial/tutorials.js';
import '../tutorial/tutorial.css';

// Pictures of the real canvas, taken by scripts/capture-tutorial-shots.mjs.
const shots = import.meta.glob('../tutorial/shots/*.webp', { eager: true, query: '?url', import: 'default' });
const shotOf = (id, locale) => shots[`../tutorial/shots/${id}.${locale === 'ko' ? 'ko' : 'en'}.webp`];

const PERMISSIONS = {
  write: '쓰기 권한이 있으면 쓸 수 있어요.',
  execute: '쓰기 권한과 실행 권한이 필요해요.',
  cluster: '쓰기 권한과 실행 권한, 그리고 서버에 연결된 Kubernetes 클러스터가 필요해요.',
  admin: '캔버스 관리자만 만들 수 있어요.',
};
const START = [
  '워크스페이스에서 캔버스를 만들거나 열어요.',
  '아래 도구 막대에서 도구를 골라요. 나머지 도구는 막대 오른쪽 끝의 버튼으로 여는 툴 패널에 있어요.',
  '캔버스를 클릭하거나 드래그해 객체를 놓아요.',
  '객체를 선택하면 오른쪽 설정 패널에서 모양과 동작을 바꿀 수 있어요.',
];

function Rich({ text }) {
  return tutorialParts(text).map((part, index) => (part.label ? <b className="tutorial-label" key={index}>{ui(part.label)}</b> : part.text));
}

function Header() {
  const { isAuthenticated } = useAuth();
  return <header className="tutorial-topbar"><div className="tutorial-container">
    <FreLogBrand />
    <nav aria-label={ui('튜토리얼 탐색')}><Link to="/">{ui('홈')}</Link><Link to="/tutorial" aria-current="page">{ui('튜토리얼')}</Link><Link to="/docs">{ui('문서')}</Link></nav>
    <div className="tutorial-topbar-actions"><LanguageSwitcher /><Link className="button button-dark" to={isAuthenticated ? '/search' : '/login'}>{isAuthenticated ? ui('워크스페이스') : ui('로그인')}</Link></div>
  </div></header>;
}

function Card({ tutorial, locale }) {
  const shot = shotOf(tutorial.id, locale);
  return <Link className="tutorial-card" to={tutorialPath(tutorial.id)}>
    <span className="tutorial-card-shot">{shot ? <img src={shot} alt="" loading="lazy" decoding="async" /> : <Icon name={tutorial.icon} size={30} />}</span>
    <strong><Icon name={tutorial.icon} size={16} />{ui(tutorial.label)}</strong>
    <span className="tutorial-card-text">{tutorialText(tutorial, locale).intro}</span>
  </Link>;
}

function TutorialIndex({ locale }) {
  const [query, setQuery] = useState('');
  const fieldId = useId();
  const found = searchTutorials(query, locale, ui);
  return <main className="tutorial-container tutorial-index">
    <section className="tutorial-welcome">
      <div><h1>{ui('캔버스 객체 튜토리얼')}</h1>
        <p>{ui('객체마다 무엇에 쓰는지, 어떻게 만들고 다루는지 하나씩 따라 해 볼 수 있어요.')}</p>
        <label className="tutorial-search" htmlFor={fieldId}><Icon name="search" size={17} /><input id={fieldId} name="tutorial-search" type="search" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} placeholder={ui('객체 이름이나 하고 싶은 일로 찾기')} aria-label={ui('튜토리얼 검색')} /></label></div>
      <div className="tutorial-start"><h2>{ui('처음이라면')}</h2><ol>{START.map(step => <li key={step}>{ui(step)}</li>)}</ol></div>
    </section>
    <p className="sr-only" role="status">{query.trim() ? ui('튜토리얼 {v0}개를 찾았어요.', { v0: found.reduce((sum, category) => sum + category.tutorials.length, 0) }) : ''}</p>
    {found.map(category => <section className="tutorial-category" key={category.id} aria-labelledby={`tutorial-${category.id}`}>
      <h2 id={`tutorial-${category.id}`}>{ui(category.label)}</h2>
      <div className="tutorial-grid">{category.tutorials.map(tutorial => <Card key={tutorial.id} tutorial={tutorial} locale={locale} />)}</div>
    </section>)}
    {!found.length && <p className="tutorial-empty">{ui('찾는 튜토리얼이 없어요. 다른 낱말로 찾아보세요.')} <button type="button" onClick={() => setQuery('')}>{ui('검색 지우기')}</button></p>}
  </main>;
}

function TutorialList({ current }) {
  return tutorialCategories.map(category => <div className="tutorial-list-group" key={category.id}>
    <strong>{ui(category.label)}</strong>
    {category.tutorials.map(tutorial => <Link key={tutorial.id} to={tutorialPath(tutorial.id)} aria-current={tutorial.id === current ? 'page' : undefined}><Icon name={tutorial.icon} size={15} />{ui(tutorial.label)}</Link>)}
  </div>);
}

function TutorialArticle({ tutorial, locale }) {
  const text = tutorialText(tutorial, locale), shot = shotOf(tutorial.id, locale), name = ui(tutorial.label);
  const index = tutorials.indexOf(tutorial), previous = tutorials[index - 1], next = tutorials[index + 1];
  const list = useRef(null);
  // Keep the current tutorial in view in the side list, without moving the page.
  useEffect(() => {
    const box = list.current, link = box?.querySelector('[aria-current]');
    if (link && box.scrollHeight > box.clientHeight) box.scrollTop = link.offsetTop - box.clientHeight / 2;
  }, [tutorial.id]);
  return <div className="tutorial-container tutorial-layout">
    <nav className="tutorial-list" ref={list} aria-label={ui('튜토리얼 목록')}><TutorialList current={tutorial.id} /></nav>
    <details className="tutorial-list-mobile" key={tutorial.id}><summary>{ui('다른 객체 보기')}</summary><TutorialList current={tutorial.id} /></details>
    <main className="tutorial-article">
      <p className="tutorial-crumb"><Link to="/tutorial">{ui('튜토리얼')}</Link><span aria-hidden="true">/</span>{ui(tutorial.categoryLabel)}</p>
      <h1>{name}</h1>
      <p className="tutorial-lead">{text.intro}</p>
      {!['ko', 'en'].includes(locale) && <p className="tutorial-language">{ui('이 튜토리얼의 본문은 영어로 제공돼요.')}</p>}
      {shot && <img key={tutorial.id} className="tutorial-shot" src={shot} width="1200" height="750" alt={ui('캔버스에 놓인 {v0} 화면', { v0: name })} />}
      <dl className="tutorial-facts">
        <div><dt>{ui('찾는 곳')}</dt><dd>{ui('툴 패널')} › {ui(tutorial.categoryLabel)} › {name}</dd></div>
        {tutorial.shortcut && <div><dt>{ui('단축키')}</dt><dd><kbd>{tutorial.shortcut}</kbd></dd></div>}
        <div><dt>{ui('필요한 권한')}</dt><dd>{ui(PERMISSIONS[tutorial.needs])}</dd></div>
      </dl>
      <h2>{ui('따라 해 보기')}</h2>
      <ol className="tutorial-steps">{text.steps.map(step => <li key={step}><span><Rich text={step} /></span></li>)}</ol>
      <h2>{ui('알아 두면 좋아요')}</h2>
      <ul className="tutorial-tips">{text.tips.map(tip => <li key={tip}><Rich text={tip} /></li>)}</ul>
      {tutorial.related.length > 0 && <><h2>{ui('함께 보면 좋은 객체')}</h2>
        <div className="tutorial-grid is-related">{tutorial.related.map(id => <Card key={id} tutorial={findTutorial(id)} locale={locale} />)}</div></>}
      <nav className="tutorial-pager" aria-label={ui('이전·다음 튜토리얼')}>
        {previous ? <Link to={tutorialPath(previous.id)}><small>{ui('이전')}</small>{ui(previous.label)}</Link> : <span />}
        {next ? <Link className="is-next" to={tutorialPath(next.id)}><small>{ui('다음')}</small>{ui(next.label)}</Link> : <span />}
      </nav>
    </main>
  </div>;
}

export default function TutorialPage() {
  useUiLocale();
  const { tutorialId } = useParams(), locale = getLocale();
  const tutorial = tutorialId ? findTutorial(tutorialId) : null;
  if (tutorialId && !tutorial) return <Navigate to="/tutorial" replace />;
  return <div className="object-tutorial"><Header />{tutorial ? <TutorialArticle tutorial={tutorial} locale={locale} /> : <TutorialIndex locale={locale} />}</div>;
}
