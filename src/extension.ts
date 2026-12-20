import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  const disposable = vscode.commands.registerCommand('dbNavigator.addConnection', () => {
    vscode.window.showInformationMessage('DB Navigator: connection setup not wired yet.');
  });

  context.subscriptions.push(disposable);
}

export function deactivate(): void {
  // cleanup happens here later
}
