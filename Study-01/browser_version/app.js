/* Created: 2026-11-19
 * 캔버스 그리기는 web_version/static/js/app.js와 같고, 인식만 서버 대신 브라우저에서 한다.
 * (inference.js가 common/의 전처리와 CNN을 자바스크립트로 옮긴 것)
 */

(function () {
  "use strict";

  var canvas = document.getElementById("canvas");
  var context = canvas.getContext("2d");
  var digitEl = document.getElementById("digit");
  var confidenceEl = document.getElementById("confidence");
  var previewEl = document.getElementById("preview");
  var scoresEl = document.getElementById("scores");
  var statusEl = document.getElementById("status");
  var clearButton = document.getElementById("clear");
  var recognizeButton = document.getElementById("recognize");
  var undoButton = document.getElementById("undo");
  var brushInput = document.getElementById("brush");

  var BRUSH_WIDTH = 22;
  var isDrawing = false;
  var hasDrawing = false;

  // 획을 시작하기 직전의 캔버스를 쌓아 두고 Undo로 되돌린다.
  var MAX_UNDO = 20;
  var history = [];
  var strokes = 0;
  var LOW_CONFIDENCE = 60;
  var model = null;

  // 미리보기용 28x28 캔버스. 모델이 실제로 본 그림을 보여 준다.
  var previewCanvas = document.createElement("canvas");
  previewCanvas.width = previewCanvas.height = 28;

  // 데스크톱 버전과 입력을 정확히 맞추려고 캔버스를 흰색으로 시작한다.
  function resetCanvas() {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  context.lineWidth = BRUSH_WIDTH;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = "#000000";
  resetCanvas();

  // 마우스·터치 이벤트를 캔버스 좌표로 옮긴다. 작은 화면에서는 CSS가 캔버스를
  // 축소할 수 있으므로 그 비율을 반영해야 한다.
  function pointFromEvent(event) {
    var rect = canvas.getBoundingClientRect();
    var source = event.touches && event.touches.length ? event.touches[0] : event;
    return {
      x: (source.clientX - rect.left) * (canvas.width / rect.width),
      y: (source.clientY - rect.top) * (canvas.height / rect.height)
    };
  }

  function startStroke(event) {
    event.preventDefault();
    history.push(context.getImageData(0, 0, canvas.width, canvas.height));
    if (history.length > MAX_UNDO) {
      history.shift();
    }
    context.lineWidth = Number(brushInput.value);
    isDrawing = true;
    hasDrawing = true;
    strokes += 1;

    var point = pointFromEvent(event);
    context.beginPath();
    context.moveTo(point.x, point.y);

    // 한 번 톡 찍었을 때도 아무것도 아닌 대신 점 하나는 남아야 한다.
    context.lineTo(point.x + 0.01, point.y + 0.01);
    context.stroke();
  }

  function extendStroke(event) {
    if (!isDrawing) {
      return;
    }
    event.preventDefault();

    var point = pointFromEvent(event);
    context.lineTo(point.x, point.y);
    context.stroke();
  }

  function endStroke() {
    isDrawing = false;
  }

  canvas.addEventListener("mousedown", startStroke);
  canvas.addEventListener("mousemove", extendStroke);
  window.addEventListener("mouseup", endStroke);
  canvas.addEventListener("mouseleave", endStroke);

  canvas.addEventListener("touchstart", startStroke, { passive: false });
  canvas.addEventListener("touchmove", extendStroke, { passive: false });
  canvas.addEventListener("touchend", endStroke);

  function setStatus(message, isError) {
    statusEl.textContent = message || "";
    statusEl.classList.toggle("is-error", Boolean(isError));
  }

  function resetResult() {
    digitEl.textContent = "-";
    confidenceEl.textContent = "Confidence: -";
    confidenceEl.classList.remove("is-low");
    previewEl.classList.remove("is-visible");
    previewEl.removeAttribute("src");
    scoresEl.replaceChildren();
  }

  function undo() {
    if (!history.length) {
      return;
    }
    context.putImageData(history.pop(), 0, 0);
    strokes -= 1;
    hasDrawing = strokes > 0;
    resetResult();
    setStatus("");
  }

  function clearAll() {
    resetCanvas();
    hasDrawing = false;
    history = [];
    strokes = 0;
    resetResult();
    setStatus("");
  }

  function renderScores(scores, predicted) {
    scoresEl.replaceChildren();

    scores.forEach(function (value, label) {
      var item = document.createElement("li");
      if (label === predicted) {
        item.classList.add("is-top");
      }

      var name = document.createElement("span");
      name.textContent = String(label);

      var bar = document.createElement("span");
      bar.className = "bar";
      var fill = document.createElement("span");
      fill.style.width = Math.max(value, 0.5) + "%";
      bar.appendChild(fill);

      var percent = document.createElement("span");
      percent.textContent = value.toFixed(1) + "%";

      item.appendChild(name);
      item.appendChild(bar);
      item.appendChild(percent);
      scoresEl.appendChild(item);
    });
  }

  function renderPreview(pixels) {
    var ctx = previewCanvas.getContext("2d");
    var image = ctx.createImageData(28, 28);
    for (var i = 0; i < pixels.length; i++) {
      image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = pixels[i];
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    previewEl.src = previewCanvas.toDataURL("image/png");
    previewEl.classList.add("is-visible");
  }

  function recognize() {
    // Enter를 누르면 포커스된 Recognize 버튼의 클릭도 함께 일어난다. 그래서
    // 버튼에만 맡기지 않고 여기서도 disabled 여부를 확인한다.
    if (recognizeButton.disabled || !model) {
      return;
    }

    if (!hasDrawing) {
      setStatus("Draw a digit first.", true);
      return;
    }

    var image = context.getImageData(0, 0, canvas.width, canvas.height);
    var input = MnistInference.preprocess(image.data, canvas.width, canvas.height);
    if (!input.hasInk) {
      // 빈 캔버스도 그럴듯한 숫자를 내놓으므로 먼저 걸러 낸다(웹 버전의 400 응답과 같은 역할).
      resetResult();
      setStatus("The canvas looks empty. Draw a digit first.", true);
      return;
    }

    var data = model.predict(input.pixels);
    digitEl.textContent = String(data.digit);
    confidenceEl.textContent = "Confidence: " + data.confidence.toFixed(1) + "%";
    confidenceEl.classList.toggle("is-low", data.confidence < LOW_CONFIDENCE);
    renderPreview(input.pixels);
    renderScores(data.scores, data.digit);
    setStatus(data.confidence < LOW_CONFIDENCE ? "Not sure about this one. Try a bigger, clearer digit." : "");
  }

  clearButton.addEventListener("click", clearAll);
  recognizeButton.addEventListener("click", recognize);
  undoButton.addEventListener("click", undo);

  document.addEventListener("keydown", function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    } else if (event.key === "Enter") {
      recognize();
    } else if (event.key === "Escape") {
      clearAll();
    }
  });

  // 가중치(model/weights.js)는 페이지와 함께 읽혀 있다. 디코딩만 하면 바로 쓸 수 있다.
  try {
    model = MnistInference.createModel(MNIST_WEIGHTS);
    recognizeButton.disabled = false;
    setStatus("");
  } catch (error) {
    setStatus("Could not load the model: " + error.message, true);
  }
})();
