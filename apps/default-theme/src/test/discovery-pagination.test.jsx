import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExplorePage } from '../pages/explore/ExplorePage.jsx';

const state = vi.hoisted(() => ({ totalPages: 2, clickLoadMore: undefined, loadDiscovery: vi.fn() }));

vi.mock('../services/discovery-service.js', () => ({
  getDiscoverySnapshot: () => ({
    source: 'live',
    items: [{ id: 1, title: '第一页内容' }],
    pagination: { currentPage: 1, totalPages: state.totalPages },
  }),
  loadDiscovery: state.loadDiscovery,
  normalizeDiscoverySort: (sort) => sort || 'latest',
}));

vi.mock('../layouts/AppShell.jsx', () => ({ AppShell: ({ children }) => children }));
vi.mock('../features/feed/FeedCollection.jsx', () => ({ FeedCollection: () => null }));
vi.mock('../features/feed/FeedLayout.jsx', () => ({ FeedLayoutControl: () => null }));
vi.mock('../ui/index.js', async (importOriginal) => ({
  ...await importOriginal(),
  Button: ({ label, onClick }) => {
    if (label === '加载更多') state.clickLoadMore = onClick;
    return <button type="button">{label}</button>;
  },
}));

function renderTopic(slug) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/topic/${slug}`]}>
      <Routes><Route path="/topic/:slug" element={<ExplorePage topic />} /></Routes>
    </MemoryRouter>,
  );
}

describe('topic pagination', () => {
  beforeEach(() => {
    state.totalPages = 2;
    state.clickLoadMore = undefined;
    state.loadDiscovery.mockReset();
    state.loadDiscovery.mockResolvedValue({ items: [{ id: 31 }], pagination: { currentPage: 2 } });
  });

  it.each(['2-城市漫步', '8-随手记录'])('requests the next page of the current topic (%s)', (slug) => {
    expect(renderTopic(slug)).toContain('加载更多');
    state.clickLoadMore();
    expect(state.loadDiscovery).toHaveBeenCalledOnce();
    expect(state.loadDiscovery).toHaveBeenCalledWith({
      topic: true,
      query: slug,
      sort: 'latest',
      page: 2,
      signal: expect.any(AbortSignal),
    });
  });

  it('hides the load-more action when the topic has only one page', () => {
    state.totalPages = 1;
    expect(renderTopic('2-城市漫步')).not.toContain('加载更多');
  });
});
