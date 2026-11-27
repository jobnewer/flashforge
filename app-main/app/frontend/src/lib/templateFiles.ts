import revenueHtml from '../templates/tpl-revenue/index.html?raw';
import revenueCss from '../templates/tpl-revenue/style.css?raw';
import revenueJs from '../templates/tpl-revenue/app.js?raw';
import coffeeHtml from '../templates/tpl-coffee/index.html?raw';
import coffeeCss from '../templates/tpl-coffee/style.css?raw';
import coffeeJs from '../templates/tpl-coffee/app.js?raw';
import launchHtml from '../templates/tpl-launch/index.html?raw';
import launchCss from '../templates/tpl-launch/style.css?raw';
import launchJs from '../templates/tpl-launch/app.js?raw';
import gameHtml from '../templates/tpl-tic-tac-toe/index.html?raw';
import gameCss from '../templates/tpl-tic-tac-toe/style.css?raw';
import gameJs from '../templates/tpl-tic-tac-toe/app.js?raw';
import habitHtml from '../templates/tpl-habit/index.html?raw';
import habitCss from '../templates/tpl-habit/style.css?raw';
import habitJs from '../templates/tpl-habit/app.js?raw';
import { createProject } from './generator';
import type { ModelId, Project, ProjectFile, Template } from './types';

/**
 * 模板的可运行初始文件（真实 HTML/CSS/JS），与 TEMPLATES 中的模板 id 一一对应。
 * 从模板创建项目时写入项目，登录用户还会经草稿快照同步到 agent-core 工作区，
 * 因此模板项目与其工作区目录都不会是空的。
 */
const SOURCES: Record<string, { html: string; css: string; js: string }> = {
  'tpl-revenue': { html: revenueHtml, css: revenueCss, js: revenueJs },
  'tpl-coffee': { html: coffeeHtml, css: coffeeCss, js: coffeeJs },
  'tpl-launch': { html: launchHtml, css: launchCss, js: launchJs },
  'tpl-tic-tac-toe': { html: gameHtml, css: gameCss, js: gameJs },
  'tpl-habit': { html: habitHtml, css: habitCss, js: habitJs },
};

/** 返回模板的初始文件；未知模板返回空数组，调用方按普通需求处理。 */
export function getTemplateFiles(templateId: string | null): ProjectFile[] {
  const source = templateId ? SOURCES[templateId] : undefined;
  if (!source) return [];
  return [
    { path: 'index.html', language: 'html', content: source.html },
    { path: 'style.css', language: 'css', content: source.css },
    { path: 'app.js', language: 'javascript', content: source.js },
  ];
}

/**
 * 以模板元数据（名称 / 类型 / 主题色 / 初始文件）创建项目。
 * 模板自带完整初始产物，不经过 Agent 生成：登录分支同样直接落库即完成；
 * 后续在工作区发起迭代时，后端会把草稿快照同步进 agent-core 工作区，Agent 在模板基础上继续。
 */
export function createTemplateProject(template: Template, model: ModelId): Project {
  const created = createProject(template.prompt, model);
  return {
    ...created,
    name: template.name,
    kind: template.kind,
    accent: template.accent,
    files: getTemplateFiles(template.id),
  };
}
