import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampPage,
  DEFAULT_PAGE_SIZE,
  getTotalPages,
  getVisiblePageNumbers,
  PAGE_SIZE_OPTIONS,
  paginateItems,
} from '../lib/pagination';

test('Pagination defaults and options match 10 / [10, 20, 50]', () => {
  assert.equal(DEFAULT_PAGE_SIZE, 10);
  assert.deepEqual([...PAGE_SIZE_OPTIONS], [10, 20, 50]);
});

test('paginateItems slices 74 facilities across 8 pages and computes exact range labels', () => {
  const facilities = Array.from({ length: 74 }, (_, i) => `Facility ${i + 1}`);

  const page1 = paginateItems(facilities, 1, 10);
  assert.equal(page1.currentPage, 1);
  assert.equal(page1.totalPages, 8);
  assert.equal(page1.totalItems, 74);
  assert.equal(page1.startItem, 1);
  assert.equal(page1.endItem, 10);
  assert.equal(page1.items.length, 10);
  assert.equal(page1.items[0], 'Facility 1');
  assert.equal(page1.items[9], 'Facility 10');
  assert.equal(page1.hasPrevious, false);
  assert.equal(page1.hasNext, true);

  const page8 = paginateItems(facilities, 8, 10);
  assert.equal(page8.currentPage, 8);
  assert.equal(page8.startItem, 71);
  assert.equal(page8.endItem, 74);
  assert.equal(page8.items.length, 4);
  assert.deepEqual(page8.items, ['Facility 71', 'Facility 72', 'Facility 73', 'Facility 74']);
  assert.equal(page8.hasPrevious, true);
  assert.equal(page8.hasNext, false);

  const size20 = paginateItems(facilities, 2, 20);
  assert.equal(size20.totalPages, 4);
  assert.equal(size20.startItem, 21);
  assert.equal(size20.endItem, 40);

  const size50 = paginateItems(facilities, 2, 50);
  assert.equal(size50.totalPages, 2);
  assert.equal(size50.startItem, 51);
  assert.equal(size50.endItem, 74);
});

test('paginateItems handles empty lists and clamps out-of-range pages cleanly', () => {
  const empty = paginateItems([], 3, 10);
  assert.equal(empty.currentPage, 1);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.totalItems, 0);
  assert.equal(empty.startItem, 0);
  assert.equal(empty.endItem, 0);
  assert.equal(empty.hasPrevious, false);
  assert.equal(empty.hasNext, false);

  const items = Array.from({ length: 15 }, (_, i) => i + 1);
  assert.equal(clampPage(5, items.length, 10), 2);
  assert.equal(clampPage(0, items.length, 10), 1);
  assert.equal(getTotalPages(0, 10), 1);

  const clamped = paginateItems(items, 5, 10);
  assert.equal(clamped.currentPage, 2);
  assert.deepEqual(clamped.items, [11, 12, 13, 14, 15]);
});

test('getVisiblePageNumbers formats compact page lists with ellipses when needed', () => {
  assert.deepEqual(getVisiblePageNumbers(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(getVisiblePageNumbers(1, 8), [1, 2, 3, 4, 'ellipsis', 8]);
  assert.deepEqual(getVisiblePageNumbers(4, 8), [1, 2, 3, 4, 5, 'ellipsis', 8]);
  assert.deepEqual(getVisiblePageNumbers(5, 12), [1, 'ellipsis', 4, 5, 6, 'ellipsis', 12]);
  assert.deepEqual(getVisiblePageNumbers(12, 12), [1, 'ellipsis', 9, 10, 11, 12]);
});
