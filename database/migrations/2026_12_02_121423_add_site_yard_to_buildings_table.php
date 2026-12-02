<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Where a building site keeps its pallets of hollow blocks, chosen by an admin ({lat, lng}); the block
 * carriers walk between it and the wall. Null: placed automatically beside the crane, as before.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('buildings', function (Blueprint $table) {
            $table->json('site_yard')->nullable()->after('construction_style');
        });
    }

    public function down(): void
    {
        Schema::table('buildings', function (Blueprint $table) {
            $table->dropColumn('site_yard');
        });
    }
};
