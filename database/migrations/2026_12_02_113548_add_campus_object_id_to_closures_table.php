<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * An announcement can close (or specially open) one gate: "Gate 2 closed today". Removing the gate
 * removes its announcements, like a building's.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('closures', function (Blueprint $table) {
            $table->foreignId('campus_object_id')->nullable()->after('node_id')->constrained('campus_objects')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('closures', function (Blueprint $table) {
            $table->dropConstrainedForeignId('campus_object_id');
        });
    }
};
