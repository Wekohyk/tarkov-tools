// Compact json.tarkov.dev/{regular,pve}/tasks conditions, in upstream order.
const rows = {
  regular: [
    [
      1,
      25,
      '6761f28a022f60bb320f3e95',
      ['5d484fdf654e7600691aadf8', 1],
      ['5d484fd6654e76051d3cc791', 2],
      ['5d484fd1654e76006732bf2e', 2],
      10000000,
    ],
    [
      2,
      30,
      '6761ff17cdc36bd66102e9d0',
      ['Strength', 10],
      ['Endurance', 10],
      ['Charisma', 7],
      ['5d484fdf654e7600691aadf8', 1],
      ['5d484fd6654e76051d3cc791', 2],
      ['5d484fd1654e76006732bf2e', 2],
      15000000,
    ],
    [
      3,
      35,
      '6848100b00afffa81f09e365',
      ['Strength', 10],
      ['Endurance', 10],
      ['Charisma', 7],
      ['5d484fdf654e7600691aadf8', 1],
      ['5d484fd6654e76051d3cc791', 2],
      ['5d484fd1654e76006732bf2e', 2],
      15000000,
    ],
    [
      4,
      40,
      '68481881f43abfdda2058369',
      ['Strength', 15],
      ['Endurance', 15],
      ['Charisma', 12],
      ['5d484fdf654e7600691aadf8', 1],
      ['5d484fd6654e76051d3cc791', 2],
      ['5d484fd1654e76006732bf2e', 2],
      15000000,
    ],
    [
      5,
      47,
      '5c51aac186f77432ea65c552',
      ['Strength', 20],
      ['Endurance', 20],
      ['Charisma', 20],
      ['5d484fdf654e7600691aadf8', 2],
      ['5d484fb3654e7600681d9314', 3],
      20000000,
      ['5d484fd6654e76051d3cc791', 3],
    ],
    [
      6,
      47,
      '5c51aac186f77432ea65c552',
      ['Strength', 20],
      ['Endurance', 20],
      ['Charisma', 20],
      ['5d484fdf654e7600691aadf8', 2],
      ['5d484fb3654e7600681d9314', 3],
      ['5d484fd6654e76051d3cc791', 3],
      20000000,
    ],
  ],
  pve: [
    [1, 15, 5000000],
    [
      2,
      25,
      '6aad73ddedf6e9696e0f60d4',
      ['Strength', 10],
      ['Endurance', 10],
      ['Charisma', 7],
      ['5d484fdf654e7600691aadf8', 1],
      ['5d484fd6654e76051d3cc791', 2],
      ['5d484fd1654e76006732bf2e', 2],
      10000000,
    ],
    [
      3,
      35,
      '6aad73e67a336545ed0657f3',
      ['Strength', 10],
      ['Endurance', 10],
      ['Charisma', 7],
      ['5d484fdf654e7600691aadf8', 1],
      ['5d484fd6654e76051d3cc791', 2],
      ['5d484fd1654e76006732bf2e', 2],
      15000000,
    ],
    [
      4,
      40,
      ['Strength', 15],
      ['Endurance', 15],
      ['Charisma', 12],
      ['5d484fdf654e7600691aadf8', 1],
      ['5d484fd6654e76051d3cc791', 2],
      ['5d484fd1654e76006732bf2e', 2],
      15000000,
    ],
    [
      5,
      47,
      '5c51aac186f77432ea65c552',
      ['Strength', 20],
      ['Endurance', 20],
      ['Charisma', 20],
      ['5d484fdf654e7600691aadf8', 2],
      ['5d484fb3654e7600681d9314', 3],
      20000000,
      ['5d484fd6654e76051d3cc791', 3],
    ],
    [
      6,
      47,
      '5c51aac186f77432ea65c552',
      ['Strength', 20],
      ['Endurance', 20],
      ['Charisma', 20],
      ['5d484fdf654e7600691aadf8', 2],
      ['5d484fb3654e7600681d9314', 3],
      ['5d484fd6654e76051d3cc791', 3],
      20000000,
    ],
  ],
}
export const collector = '5c51aac186f77432ea65c552'
export const fourth = '68481881f43abfdda2058369'
export const stations = {
  '5d484fb3654e7600681d9314': '安保',
  '5d484fd1654e76006732bf2e': '营养部',
  '5d484fd6654e76051d3cc791': '休息区',
  '5d484fdf654e7600691aadf8': '情报中心',
}
export function prestigeFixture(mode) {
  return rows[mode].map(([level, ...values]) => ({
    id: 'p' + level,
    level,
    name: '转生 ' + level,
    rewards: ['外观 · 奖励'],
    conditions: values.map((v, i) => {
      const base = { id: String(i), description: '' }
      if (typeof v === 'string') return { ...base, type: 'taskStatus', taskId: v, taskStatus: ['complete'] }
      if (typeof v === 'number')
        return v < 100
          ? { ...base, type: 'playerLevel', playerLevel: v }
          : { ...base, type: 'haveItem', count: v, itemName: '卢布', itemIds: ['rub'] }
      const [key, n] = v
      return stations[key]
        ? { ...base, type: 'hideoutStation', stationId: key, stationName: stations[key], stationLevel: n }
        : { ...base, type: 'skill', skill: key, skillLevel: n }
    }),
  }))
}
