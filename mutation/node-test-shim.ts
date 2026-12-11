import { expect, test as vitestTest, vi } from 'vitest';

type MockMethod = (object: object, key: string, implementation: (...args: never[]) => unknown) => unknown;

function adapter(context: unknown) {
  return {
    mock: {
      method: ((object: object, key: string, implementation: (...args: never[]) => unknown) => {
        const spy = vi.spyOn(object, key as never);
        spy.mockImplementation(implementation as never);
        return spy;
      }) as MockMethod,
    },
    assert: {
      snapshot: (value: unknown) => {
        expect(value).toMatchSnapshot();
      },
    },
  };
}

function test(name: string, optionsOrFn: unknown, maybeFn?: unknown) {
  const fn = typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn;
  const options = typeof optionsOrFn === 'function' ? undefined : optionsOrFn;
  const wrapped = (context: unknown) => (fn as (ctx: unknown) => unknown)(adapter(context));
  if (options) {
    return vitestTest(name, options as never, wrapped);
  }
  return vitestTest(name, wrapped);
}

export default test;
export { test };
