# remlink/touch

Removes the hand from the touch input.

## Classes

### PalmFilter

Takes all pen and touch samples. Returns only the samples of the fingers.

#### Constructors

##### Constructor

```ts
new PalmFilter(palmMs?: number): PalmFilter;
```

###### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `palmMs?` | `number` | `PALM_MS` |

###### Returns

[`PalmFilter`](#palmfilter)

#### Methods

##### pen()

```ts
pen(samples: PenSample[]): TouchSample[];
```

Takes pen samples. The hand is near when the pen is near. Returns a last
sample with `cancelled` set for each contact that is the hand.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | [`PenSample`](protocol.md#pensample)[] |

###### Returns

[`TouchSample`](protocol.md#touchsample)[]

##### touch()

```ts
touch(samples: TouchSample[]): TouchSample[];
```

Takes touch samples. Returns the samples of the fingers, without changes.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | [`TouchSample`](protocol.md#touchsample)[] |

###### Returns

[`TouchSample`](protocol.md#touchsample)[]

##### reset()

```ts
reset(): void;
```

Forgets all contacts and the pen. It does not report the end of the contacts.

###### Returns

`void`

## Variables

### PALM\_MS

```ts
const PALM_MS: 500 = 500;
```

The time after the pen goes away in which a new contact is the hand, in ms.
