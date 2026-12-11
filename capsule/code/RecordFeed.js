import record from './journal.js';

export default function ({ amount }) {
  return record('feed', amount);
}
