'use strict';
const vscode = require('vscode');
const { AwaitController } = require('./await_controller.js');
const { KeyboardMacro } = require('./keyboard_macro.js');
const { TypingDetector } = require('./typing_detector.js');
const { HelperContext } = require('./helper_context.js');
const internalCommands = require('./internal_commands.js');

const awaitController = AwaitController();
const keyboardMacro = KeyboardMacro({ awaitController });
const typingDetector = TypingDetector();
const helperContext = HelperContext();

const api = (function() {
    // This global session is a workaround for the early dynamic-macro extension.
    // https://github.com/tshino/vscode-dynamic-macro
    const globalSession = keyboardMacro.newSession();

    return {
        startBackgroundRecording: globalSession.startRecording,
        stopBackgroundRecording: globalSession.stopRecording,
        getRecentBackgroundRecords: globalSession.getRecentSequence,
        areEqualRecords: keyboardMacro.areEqualRecords,

        // Background Recording API
        newSession: function() {
            const session = keyboardMacro.newSession();
            return {
                startRecording: session.startRecording,
                stopRecording: session.stopRecording,
                getRecentSequence: session.getRecentSequence,
                areEqualRecords: keyboardMacro.areEqualRecords,
                close: session.close,
            };
        },
    };
})();

function activate(context) {
    const CommandPrefix = 'kb-macro.';
    const ContextPrefix = 'kb-macro.';

    const registerCommand = function(name, func) {
        const commandName = CommandPrefix + name;
        context.subscriptions.push(
            vscode.commands.registerCommand(commandName, func)
        );
    };
    const addEventListener = function(event, func) {
        const disposable = event(func);
        if (disposable) {
            context.subscriptions.push(disposable);
        }
    };

    registerCommand('startRecording', keyboardMacro.startRecording);
    registerCommand('cancelRecording', keyboardMacro.cancelRecording);
    registerCommand('finishRecording', keyboardMacro.finishRecording);
    registerCommand('finishRecordingFromStatusBar', function() {
        keyboardMacro.finishRecording();
        if (vscode.window.activeTextEditor) {
            return vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
        }
    });
    registerCommand('copyMacroAsKeybinding', keyboardMacro.copyMacroAsKeybinding);
    registerCommand('playback', keyboardMacro.playback);
    registerCommand('abortPlayback', keyboardMacro.abortPlayback);
    registerCommand('repeatPlayback', keyboardMacro.repeatPlayback);
    registerCommand('repeatPlaybackTillEndOfFile', keyboardMacro.repeatPlaybackTillEndOfFile);
    registerCommand('wrap', keyboardMacro.wrap);

    keyboardMacro.registerInternalCommand('$type', internalCommands.performType);
    keyboardMacro.registerInternalCommand('$moveCursor', internalCommands.performCursorMotion);

    const modeIndicator = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 110);
    modeIndicator.text = "REC";
    modeIndicator.name = "Keyboard Macro Recording State";
    modeIndicator.tooltip = "Click to finish recording the keyboard macro";
    modeIndicator.command = CommandPrefix + 'finishRecordingFromStatusBar';
    context.subscriptions.push(modeIndicator);

    addEventListener(
        keyboardMacro.onChangeRecordingState,
        function({ recording, reason }) {
            const contextName = ContextPrefix + 'recording';
            vscode.commands.executeCommand('setContext', contextName, recording);

            if (recording) {
                modeIndicator.show();
                vscode.window.setStatusBarMessage('Recording started!', 3000);
            } else {
                modeIndicator.hide();
                if (reason === keyboardMacro.RecordingStateReason.Cancel) {
                    vscode.window.setStatusBarMessage('Recording canceled!', 3000);
                } else {
                    vscode.window.setStatusBarMessage('Recording finished!', 3000);
                }
            }
        }
    );
    addEventListener(
        keyboardMacro.onChangeActiveState,
        function({ active }) {
            if (active) {
                typingDetector.start();
            } else {
                typingDetector.stop();
            }

            const contextName = ContextPrefix + 'active';
            vscode.commands.executeCommand('setContext', contextName, active);
        }
    );
    addEventListener(
        keyboardMacro.onChangePlaybackState,
        function({ playing, reason }) {
            const contextName = ContextPrefix + 'playing';
            vscode.commands.executeCommand('setContext', contextName, playing);

            if (playing === false && reason === keyboardMacro.PlaybackStateReason.Abort) {
                vscode.window.setStatusBarMessage('Playback aborted!', 3000);
            }
        }
    );
    addEventListener(
        helperContext.onChangeContext,
        function({ name, value }) {
            const contextName = ContextPrefix + name;
            vscode.commands.executeCommand('setContext', contextName, value);
        }
    );
    addEventListener(
        keyboardMacro.onBeginWrappedCommand,
        function(wrapMode) {
            if (wrapMode === 'side-effect') {
                typingDetector.setAloneEnabled(true);
            } else {
                typingDetector.suspend();
            }
        }
    );
    addEventListener(
        keyboardMacro.onEndWrappedCommand,
        function(wrapMode) {
            if (wrapMode === 'side-effect') {
                typingDetector.setAloneEnabled(false);
            } else {
                typingDetector.resume();
            }
        }
    );
    addEventListener(
        vscode.workspace.onDidChangeTextDocument,
        function(event) {
            awaitController.processDocumentChangeEvent(event);
            typingDetector.processDocumentChangeEvent(event);
        }
    );
    addEventListener(
        vscode.window.onDidChangeTextEditorSelection,
        function(event) {
            awaitController.processSelectionChangeEvent(event);
            typingDetector.processSelectionChangeEvent(event);
            helperContext.processSelectionChangeEvent(event);
        }
    );
    addEventListener(
        vscode.window.onDidChangeActiveTextEditor,
        function(textEditor) {
            helperContext.processActiveTextEditorChangeEvent(textEditor);
        }
    );
    addEventListener(
        typingDetector.onDetectTyping,
        function(type, args) {
            if (type === typingDetector.TypingType.Direct) {
                keyboardMacro.push({
                    command: '$type',
                    args: args
                });
            } else if (type === typingDetector.TypingType.Default) {
                keyboardMacro.push({
                    command: 'default:type',
                    args: args
                });
            }
        }
    );
    addEventListener(
        typingDetector.onDetectCursorMotion,
        function(type, args) {
            if (type === typingDetector.CursorMotionType.Trailing ||
                type === typingDetector.CursorMotionType.Alone) {
                keyboardMacro.push({
                    command: '$moveCursor',
                    args: args
                });
            }
        }
    );

    helperContext.reset(vscode.window.activeTextEditor);

    return api;
}

function deactivate() {}

module.exports = {
    activate,
    deactivate,

    // for testing
    awaitController,
    keyboardMacro,
    api,
};
