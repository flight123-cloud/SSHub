/** 分组颜色标记：用于区分生产 / 测试等环境 */
export const GROUP_COLORS: { key: string; label: string; color: string }[] = [
  { key: 'red', label: '红色', color: '#f0616d' },
  { key: 'orange', label: '橙色', color: '#f0883e' },
  { key: 'yellow', label: '黄色', color: '#e0b33a' },
  { key: 'green', label: '绿色', color: '#3fb96b' },
  { key: 'blue', label: '蓝色', color: '#4f8cff' },
  { key: 'purple', label: '紫色', color: '#a371f7' },
  { key: 'gray', label: '灰色', color: '#8b919c' }
]

export function groupColor(key: string | undefined): string | undefined {
  return GROUP_COLORS.find((c) => c.key === key)?.color
}
