import * as memory from './memory.js';

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description: '当你需要用户补充信息、确认选项或做决定时，调用此工具向用户提问。调用后本轮回答会暂停，等待用户回答。',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: '要问用户的问题' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: '可选的快捷选项，最多 4 个；没有选项时省略',
          },
        },
        required: ['question'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description: '把用户明确要求长期记住的信息写入长期记忆。只保存稳定、可复用的事实或偏好，不要保存一次性内容。',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: '要记住的完整内容' },
          tags: { type: 'array', items: { type: 'string' }, description: '可选标签' },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall',
      description: '从长期记忆中检索与当前问题相关的内容。回答涉及用户偏好、历史约定或个人信息时先调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词；留空则返回最近的记忆' },
        },
      },
    },
  },
];

export function executeTool(name, args) {
  if (name === 'remember') {
    const m = memory.addMemory(args?.content, args?.tags);
    return m ? `已记住：${m.content}` : '记忆内容为空，未保存';
  }
  if (name === 'recall') {
    const list = memory.searchMemories(args?.query || '', 8);
    if (!list.length) return '没有找到相关记忆';
    return list.map((m, i) => `${i + 1}. ${m.content}`).join('\n');
  }
  return `未知工具：${name}`;
}
