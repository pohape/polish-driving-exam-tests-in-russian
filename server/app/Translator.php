<?php

namespace App;

use Exception;

class Translator extends Base
{
    const CHAT_GPT_PROMPT_FILE = '../config/chat_gpt_prompt.json';
    protected string $filename = 'translations.json';

    const INCORRECT = 'INCORRECT';
    const NOT_APPROVED = 'NOT_APPROVED';
    const CORRECT = 'CORRECT';

    /**
     * @param $systemMessage
     * @param $userData
     * @return array
     * @throws Exception
     */
    private static function requestOpenAI($systemMessage, $userData)
    {
        $apiKeys = getenv('OPENAI_API_KEY') ?: env('OPENAI_API_KEY');

        if (!$apiKeys) {
            throw new \Exception('OPENAI_API_KEY is not set. Provide it via environment or server/.env');
        }

        // Optional: allow comma-separated multiple keys, pick one at random.
        $keys = array_map('trim', explode(',', $apiKeys));
        $apiKey = $keys[array_rand($keys)];

        $prompt = 'Фрагмент для перевода: "' . $userData . '"';
        $model = getenv('OPENAI_MODEL') ?: env('OPENAI_MODEL') ?: 'gpt-6-luna';
        $reasoningEffort = getenv('OPENAI_REASONING_EFFORT') ?: env('OPENAI_REASONING_EFFORT') ?: 'medium';
        $maxCompletionTokens = getenv('OPENAI_MAX_COMPLETION_TOKENS') ?: env('OPENAI_MAX_COMPLETION_TOKENS');
        $data = [
            'model' => $model,
            'reasoning_effort' => $reasoningEffort,
            'messages' => [
                ['role' => 'system', 'content' => $systemMessage],
                ['role' => 'user', 'content' => $prompt]
            ]
        ];

        if ($maxCompletionTokens !== false && $maxCompletionTokens !== null && $maxCompletionTokens !== '') {
            $data['max_completion_tokens'] = (int) $maxCompletionTokens;
        }

        $headers = [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $apiKey,
        ];

        $ch = curl_init('https://api.openai.com/v1/chat/completions');
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($data));

        $response = curl_exec($ch);

        if (curl_errno($ch)) {
            throw new Exception(curl_error($ch));
        }

        $decodedResponse = json_decode($response, true);
        curl_close($ch);

        $translation = $decodedResponse['choices'][0]['message']['content'] ?? null;

        return array(
            'error' => $decodedResponse['error']['message'] ?? null,
            'approved' => false,
            'info' => empty($decodedResponse['error']['message'])
                ? [$decodedResponse['model'], $decodedResponse['usage']]
                : null,
            'prompt' => [$systemMessage, $prompt],
            'translation' => $translation,
        );
    }

    /**
     * Пояснение, которое пользователь видит после перевода. В базе не хранится.
     * Определения: Prawo o ruchu drogowym, art. 2 pkt 42b i 42c.
     */
    private static function getExplanation(string $original): string
    {
        // Только само понятие "czterokołowiec", а не прилагательное "czterokołowy"
        if (!preg_match('/czterokołow(iec|c)/iu', $original)) {
            return '';
        }

        $explanation = '"czterokołowiec" - собственная масса до 400 кг в случае перевозки людей и до 550 кг в случае перевозки грузов';

        if (stripos($original, 'lekk') !== false) {
            $explanation .= ', "czterokołowiec lekki" - это собственная масса до 350 кг и скорость до 45 км/ч';
        }

        return ' (' . $explanation . ')';
    }

    private function findOriginalByTranslation(string $translation)
    {
        foreach ($this->load()['not_approved'] as $original => $stored) {
            // Расширение присылает текст в том виде, в каком его показало: вместе с пояснением
            if ($translation === $stored || $translation === $stored . self::getExplanation((string) $original)) {
                return [(string) $original, $stored];
            }
        }

        return null;
    }

    /**
     * @param string $translation
     * @param string $type
     * @return bool
     * @throws Exception
     */
    private function mark(string $translation, string $type)
    {
        $original = $this->findOriginalByTranslation($translation);

        if (!$original) {
            throw new Exception(sprintf(
                'The original string of the translation "%s" was not found. Could it have already been processed?',
                $translation
            ));
        }

        $this->saveToTranslations($original[0], $original[1], $type);

        return true;
    }

    /**
     * @param string $translation
     * @return bool
     * @throws Exception
     */
    public function markCorrect(string $translation)
    {
        return $this->mark($translation, self::CORRECT);
    }

    /**
     * @param string $translation
     * @return bool
     * @throws Exception
     */
    public function markIncorrect(string $translation)
    {
        return $this->mark($translation, self::INCORRECT);
    }

    private function removeTranslation(string $original)
    {
        $translations = $this->load();
        unset($translations['not_approved'][$original]);
        unset($translations['incorrect'][$original]);

        return $translations;
    }

    private function saveToTranslations(string $original, string $translation, $type)
    {
        $this->exclusively(function () use ($original, $translation, $type) {
            $translations = $this->removeTranslation($original);

            if ($type == self::CORRECT) {
                $translations['approved']['others'][$original] = $translation;
            } elseif ($type == self::INCORRECT) {
                $translations['incorrect'][$original] = $translation;
            } else {
                $translations['not_approved'][$original] = $translation;
            }

            $this->save($translations);
        });
    }

    private static function replaceRoadSignCyrillicCodes($text)
    {
        $replacement = function ($matches) {
            return strtr(
                $matches[0],
                [
                    'А' => 'A',
                    'В' => 'B',
                    'С' => 'C',
                    'Е' => 'E',
                    'Н' => 'H',
                    'Р' => 'P',
                    'Т' => 'T',
                    'а' => 'a',
                    'в' => 'b',
                    'с' => 'c',
                    'е' => 'e',
                    'н' => 'h',
                    'р' => 'p',
                    'т' => 't',
                ]
            );
        };

        return preg_replace_callback('/\b([А-ЯA-Z]-\d+[A-Za-zА-Яа-я]?)/u', $replacement, $text);
    }

    private static function generateDictionary(array $promptData, string $text)
    {
        $dictionary = [];
        $searchAndUpdate = function ($searchWord, $phrase) use (&$dictionary, $text) {
            if (stripos($text, $searchWord) !== false) {
                $dictionary[$phrase] = null;
            }
        };

        foreach ($promptData['dictionary_by_phrase'] as $phrase => $searchList) {
            foreach ($searchList as $searchWord) {
                $searchAndUpdate($searchWord, $phrase);
            }
        }

        foreach ($promptData['dictionary_by_search_word'] as $searchWord => $phrases) {
            foreach ($phrases as $phrase) {
                $searchAndUpdate($searchWord, $phrase);
            }
        }

        foreach ($promptData['dictionary_others'] as $searchWord => $phrase) {
            $searchAndUpdate($searchWord, $phrase);
        }

        return array_keys($dictionary);
    }

    private static function generatePrompt($text)
    {
        $promptData = json_decode(file_get_contents(__DIR__ . '/' . self::CHAT_GPT_PROMPT_FILE), true);
        $comments = [];
        $dictionary = self::generateDictionary($promptData, $text);
        $dictionaryIntro = count($dictionary) ? $promptData['dictionary_intro'] : '';

        foreach ($promptData['comments'] as $line => $searchList) {
            foreach ($searchList as $search) {
                if (stripos($text, $search) !== false) {
                    $comments[$line] = null;
                }
            }
        }

        $prompt = str_ireplace('%comments%', trim(join(' ', array_keys($comments))), $promptData['prompt']);
        $prompt = str_ireplace('%dictionary_intro%', $dictionaryIntro . PHP_EOL, $prompt);
        $prompt = str_ireplace('%dictionary%', trim(join(PHP_EOL, $dictionary)), $prompt);
        $prompt = str_ireplace(
            '%short_notice%',
            strlen($text) < 30 ? $promptData['short_notice'] : '',
            $prompt
        );

        return trim($prompt);
    }

    private function findInTranslations($original)
    {
        $original = trim(trim(trim($original), '.'));
        $translations = $this->load();

        foreach ($translations['approved'] as $category) {
            if (array_key_exists($original, $category)) {
                return [$category[$original], true];
            }
        }

        if (array_key_exists($original, $translations['not_approved'])) {
            return [$translations['not_approved'][$original], false];
        }

        return null;
    }

    private static function trimDoubleQuotes(string $string)
    {
        $string = str_ireplace('\"', '"', $string);
        $string = trim($string);

        if (substr($string, 0, 1) === '"' && substr($string, -1) === '"') {
            return substr($string, 1, -1);
        }

        return $string;
    }

    /**
     * @param $original
     * @param bool $withCache
     * @return array
     * @throws Exception
     */
    public function performTranslation($original, $withCache = true)
    {
        $original = preg_replace('/([A-Z])\s*-\s*(\d+[a-z]?)/', '$1-$2', $original);
        $original = trim(preg_replace('/\s+/', ' ', $original));

        if (strlen($original) <= 3) {
            $result = array(
                'translation' => $original,
                'approved' => true,
                'info' => 'A short string: only ' . strlen($original) . ' symbol(s)',
                'error' => null
            );
        } elseif (is_numeric($original) || preg_match('/^[0-9].{1,9}$/', $original)) {
            $result = array(
                'translation' => $original,
                'approved' => true,
                'info' => 'A number: no need to translate',
                'error' => null
            );
        } else {
            $translation = $withCache ? $this->findInTranslations($original) : null;

            if ($translation === null) {
                $apiResponse = self::requestOpenAI(
                    self::generatePrompt($original),
                    $original
                );

                if ($withCache && $apiResponse['translation'] !== null) {
                    $apiResponse['translation'] = self::trimDoubleQuotes(self::replaceRoadSignCyrillicCodes($apiResponse['translation']));
                    $this->saveToTranslations(
                        trim(trim(trim($original), '.')),
                        $apiResponse['translation'],
                        self::NOT_APPROVED
                    );
                }

                $result = $apiResponse;
            } else {
                $result = array(
                    'translation' => $translation[0],
                    'approved' => $translation[1],
                    'error' => null
                );
            }
        }

        if (!empty($result['translation'])) {
            $result['translation'] .= self::getExplanation($original);
        }

        return $result;
    }

    public function getStats(): array
    {
        $translations = $this->load();

        $approvedCount = 0;
        foreach ($translations['approved'] ?? [] as $category) {
            $approvedCount += count($category);
        }

        $notApprovedCount = count($translations['not_approved'] ?? []);

        return [
            'approved' => $approvedCount,
            'not_approved' => $notApprovedCount
        ];
    }
}
