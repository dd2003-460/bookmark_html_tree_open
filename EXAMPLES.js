/**
 * 模块使用示例
 * 演示如何在浏览器扩展中使用各个模块
 */

// ==================== 存储模块示例 ====================

// 检测运行环境
if (StorageModule.isExtension()) {
  console.log("运行在浏览器扩展中");
} else {
  console.log("运行在普通网页中");
}

// 保存数据
async function saveTreeData(data) {
  try {
    await StorageModule.storageSet(StorageModule.KEY, data);
    console.log("数据已保存");
  } catch (error) {
    console.error("保存失败:", error);
  }
}

// 读取数据
async function loadTreeData() {
  try {
    const data = await StorageModule.storageGet(StorageModule.KEY);
    console.log("加载的数据:", data);
    return data;
  } catch (error) {
    console.error("读取失败:", error);
  }
}

// 保存配置信息
async function saveConfig(config) {
  const meta = StorageModule.readMeta();
  meta.ollamaUrl = config.ollamaUrl;
  meta.ollamaModel = config.ollamaModel;
  StorageModule.writeMeta(meta);
}

// ==================== 树操作模块示例 ====================

// 初始化树
const nodes = {
  "root": {
    id: "root",
    parentId: null,
    title: "对话树",
    content: "",
    children: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
};

// 添加节点
function createNewNode(parentId, title, content) {
  const nodeId = TreeUtilsModule.addNode(nodes, {
    parentId: parentId,
    rootId: "root",
    title: title,
    content: content,
    source: { kind: "manual", createdBy: "user" }
  });
  console.log("创建的节点 ID:", nodeId);
  return nodeId;
}

// 示例：创建节点树
createNewNode("root", "第一次对话", "用户问了什么...");
createNewNode("root", "第二次对话", "用户问了什么...");

// 重命名节点
function renameNodeExample(nodeId, newTitle) {
  TreeUtilsModule.renameNode(nodes, nodeId, newTitle);
  console.log("节点已重命名");
}

// 移动节点
function moveNodeExample(nodeIds, targetParentId) {
  TreeUtilsModule.moveNodes(nodes, nodeIds, targetParentId, "root");
  console.log("节点已移动");
}

// 删除子树
function deleteNodeExample(nodeId) {
  TreeUtilsModule.removeSubtree(nodes, nodeId, "root");
  console.log("节点已删除");
}

// 扁平化树（用于导出）
function flattenExample() {
  const flat = TreeUtilsModule.flattenTree(nodes, "root");
  console.log("扁平化后的节点:", flat);
  return flat;
}

// 导出树为 JSON
function exportTreeExample() {
  const json = TreeUtilsModule.exportTree(nodes, "root");
  console.log("导出的 JSON:", json);
  return json;
}

// ==================== 抓取模块示例 ====================

// 从网页抓取消息
function scrapeConversation() {
  const messages = ScraperModule.scrapeMessages(document);
  console.log("抓取到的消息数量:", messages.length);
  console.log("消息列表:", messages);
  return messages;
}

// 按角色分组消息
function groupAndDisplayMessages() {
  const messages = ScraperModule.scrapeMessages(document);
  const grouped = ScraperModule.groupMessagesByRole(messages);
  
  console.log("分组后的消息:");
  for (const group of grouped) {
    console.log(`${group.role}: ${group.text.slice(0, 50)}...`);
  }
  
  return grouped;
}

// 导入抓取的消息到树中
async function importScrapedMessages() {
  const messages = ScraperModule.scrapeMessages(document);
  const grouped = ScraperModule.groupMessagesByRole(messages);
  
  // 创建根节点
  const conversationId = TreeUtilsModule.addNode(nodes, {
    parentId: "root",
    rootId: "root",
    title: "导入的对话",
    content: `导入了 ${grouped.length} 个回合`,
    source: { kind: "scraped", url: window.location.href }
  });
  
  // 为每个回合创建节点
  let turnIndex = 1;
  for (let i = 0; i < grouped.length; i += 2) {
    const user = grouped[i];
    const assistant = grouped[i + 1];
    
    if (user && user.role === "user") {
      const turnId = TreeUtilsModule.addNode(nodes, {
        parentId: conversationId,
        rootId: "root",
        title: `第 ${turnIndex} 轮对话`,
        content: `用户: ${user.text}\n\nAI: ${assistant?.text || ""}`,
        source: { kind: "turn", turnIndex: turnIndex - 1 }
      });
      turnIndex++;
    }
  }
  
  console.log("导入完成");
  return conversationId;
}

// ==================== AI 模块示例 ====================

// 获取 Ollama 配置
async function getConfig() {
  const meta = StorageModule.readMeta();
  const config = {
    url: meta.ollamaUrl || "http://localhost:11434",
    model: meta.ollamaModel || "llama3",
    enabled: meta.ollamaEnabled !== false
  };
  return config;
}

// 生成摘要标题
async function generateTitleExample(text) {
  const config = await getConfig();
  if (!config.enabled) {
    console.log("Ollama 未启用");
    return "默认标题";
  }
  
  try {
    const title = await OllamaModule.generateSummaryWithOllama(
      text,
      config
    );
    console.log("生成的标题:", title);
    return title;
  } catch (error) {
    console.error("生成标题失败:", error);
    return "生成失败";
  }
}

// 检测消息角色
async function detectRoleExample(text) {
  const config = await getConfig();
  if (!config.enabled) {
    console.log("Ollama 未启用");
    return "unknown";
  }
  
  try {
    const role = await OllamaModule.detectRoleWithOllama(
      text,
      config
    );
    console.log("检测到的角色:", role);
    return role;
  } catch (error) {
    console.error("角色检测失败:", error);
    return "unknown";
  }
}

// 获取可用的 AI 模型
async function listAvailableModels() {
  const config = await getConfig();
  try {
    const models = await OllamaModule.getOllamaModels(config);
    console.log("可用的模型:", models);
    return models;
  } catch (error) {
    console.error("获取模型列表失败:", error);
    return [];
  }
}

// ==================== 完整工作流示例 ====================

/**
 * 完整的对话导入工作流
 * 1. 从网页抓取消息
 * 2. 按角色分组
 * 3. 为每个回合生成 AI 标题
 * 4. 保存到存储
 */
async function completeWorkflow() {
  console.log("=== 开始完整工作流 ===");
  
  // 步骤 1: 抓取消息
  console.log("步骤 1: 抓取网页消息...");
  const messages = ScraperModule.scrapeMessages(document);
  console.log(`抓取到 ${messages.length} 条消息`);
  
  // 步骤 2: 分组
  console.log("步骤 2: 按角色分组...");
  const grouped = ScraperModule.groupMessagesByRole(messages);
  console.log(`分组为 ${grouped.length} 个组`);
  
  // 步骤 3: 创建对话节点
  console.log("步骤 3: 创建对话树...");
  const conversationId = TreeUtilsModule.addNode(nodes, {
    parentId: "root",
    rootId: "root",
    title: "新导入对话",
    content: `导入日期: ${new Date().toLocaleString()}`,
    source: { 
      kind: "scraped", 
      url: window.location.href,
      messageCount: messages.length 
    }
  });
  
  // 步骤 4: 为每个回合生成标题并创建节点
  console.log("步骤 4: 为每个回合生成 AI 标题...");
  const config = await getConfig();
  let turnIndex = 1;
  
  for (let i = 0; i < grouped.length; i += 2) {
    const user = grouped[i];
    const assistant = grouped[i + 1];
    
    if (user && user.role === "user") {
      // 尝试生成 AI 标题
      let title = user.text.slice(0, 40) + "...";
      if (config.enabled) {
        try {
          const aiTitle = await OllamaModule.generateSummaryWithOllama(
            user.text.slice(0, 150),
            config
          );
          if (aiTitle) {
            title = aiTitle.slice(0, 50);
          }
        } catch (e) {
          console.warn("AI 标题生成失败，使用默认标题");
        }
      }
      
      // 创建回合节点
      const turnId = TreeUtilsModule.addNode(nodes, {
        parentId: conversationId,
        rootId: "root",
        title: title,
        content: `用户:\n${user.text}\n\nAI:\n${assistant?.text || "(无回复)"}`,
        source: { 
          kind: "turn", 
          turnIndex: turnIndex - 1,
          fullContent: true
        }
      });
      
      console.log(`✓ 回合 ${turnIndex} 完成: ${title}`);
      turnIndex++;
    }
  }
  
  // 步骤 5: 保存到存储
  console.log("步骤 5: 保存数据...");
  await StorageModule.storageSet(StorageModule.KEY, nodes);
  
  console.log("=== 工作流完成 ===");
  console.log("创建的对话 ID:", conversationId);
  console.log("创建的回合数:", turnIndex - 1);
  
  return { conversationId, turnCount: turnIndex - 1 };
}

// ==================== 错误处理示例 ====================

/**
 * 安全的工作流（带错误处理）
 */
async function safeWorkflow() {
  try {
    console.log("开始工作流...");
    
    // 检查存储可用性
    if (!StorageModule.isExtension() && !window.localStorage) {
      throw new Error("存储不可用");
    }
    
    // 加载现有数据
    let currentNodes = await StorageModule.storageGet(StorageModule.KEY);
    if (!currentNodes) {
      // 初始化
      currentNodes = {
        root: {
          id: "root",
          parentId: null,
          title: "我的对话树",
          content: "",
          children: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      };
    }
    
    // 执行导入
    const result = await completeWorkflow();
    
    // 保存结果
    await StorageModule.storageSet(StorageModule.KEY, nodes);
    
    console.log("✓ 工作流成功完成");
    return result;
    
  } catch (error) {
    console.error("✗ 工作流失败:", error.message);
    return null;
  }
}

// ==================== 导出示例 ====================

// 如果要在其他地方使用这些示例：
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    StorageExamples: {
      saveTreeData,
      loadTreeData,
      saveConfig
    },
    TreeExamples: {
      createNewNode,
      renameNodeExample,
      moveNodeExample,
      deleteNodeExample,
      flattenExample,
      exportTreeExample
    },
    ScraperExamples: {
      scrapeConversation,
      groupAndDisplayMessages,
      importScrapedMessages
    },
    OllamaExamples: {
      generateTitleExample,
      detectRoleExample,
      listAvailableModels
    },
    Workflows: {
      completeWorkflow,
      safeWorkflow
    }
  };
}
