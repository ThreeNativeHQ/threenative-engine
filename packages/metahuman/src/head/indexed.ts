export function headValue<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("FACE data is missing an indexed value");
  return value;
}

export function headIndex<T>(data: ArrayLike<T>, index: number): T {
  return headValue(data[index]);
}
