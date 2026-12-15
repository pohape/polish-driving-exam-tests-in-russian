<?php

namespace App;

class Base
{
    protected string $filename = '';
    protected $storagePath;

    public function __construct()
    {
        $this->storagePath = app()->storagePath();
    }

    protected function load(string $filename = null)
    {
        $filename = $filename ?? $this->filename;

        if (empty($filename)) {
            return [];
        }

        $path = $this->storagePath . '/' . $filename;

        if (!file_exists($path)) {
            return [];
        }

        $file = fopen($path, 'r');
        // Ждём, если другой запрос сейчас записывает файл
        flock($file, LOCK_SH);
        $data = json_decode(stream_get_contents($file), true);
        fclose($file);

        // Нельзя считать испорченный файл пустым: следующая запись стёрла бы всю базу
        if (!is_array($data)) {
            throw new \Exception('Cannot read ' . $filename);
        }

        return $data;
    }

    protected function save($data): bool
    {
        $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);

        if ($json === false) {
            return false;
        }

        $file = fopen($this->storagePath . '/' . $this->filename, 'c');
        flock($file, LOCK_EX);
        ftruncate($file, 0);
        $res = fwrite($file, $json) === strlen($json);
        fclose($file);

        return $res;
    }

    /**
     * Выполняет "прочитать, изменить, записать" так, чтобы одновременные запросы не затирали изменения друг друга
     */
    protected function exclusively(callable $action)
    {
        $lock = fopen(sys_get_temp_dir() . '/' . $this->filename . '.lock', 'c');
        flock($lock, LOCK_EX);

        try {
            return $action();
        } finally {
            fclose($lock);
        }
    }
}
